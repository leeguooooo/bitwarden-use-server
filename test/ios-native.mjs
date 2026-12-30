// macOS only. No device, keychain, server or signing credentials are involved.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { identity, seal, random, transform } from '../ui/crypto.js'

if (process.platform !== 'darwin') throw Error('Requires macOS with the iOS Simulator SDK')
const src = resolve('src-tauri/ios-provider')
const sdk = execFileSync('xcrun', ['--sdk', 'iphonesimulator', '--show-sdk-path'], {
  encoding: 'utf8',
}).trim()
const arch = process.arch === 'arm64' ? 'arm64' : 'x86_64'
execFileSync(
  'xcrun',
  [
    '--sdk',
    'iphonesimulator',
    'clang',
    '-fsyntax-only',
    '-fobjc-arc',
    '-fblocks',
    '-fapplication-extension',
    '-target',
    arch + '-apple-ios16.0-simulator',
    '-isysroot',
    sdk,
    join(src, 'Provider.m'),
    join(src, 'Vault.m'),
  ],
  { stdio: 'inherit' },
)

const directory = mkdtempSync(join(tmpdir(), 'keytomo-ios-'))
try {
  const input = join(directory, 'check.m'),
    bin = join(directory, 'check')
  writeFileSync(
    input,
    `
#import "Vault.m"
#include <assert.h>
int main(void) {
 @autoreleasepool {
    NSDictionary *input=json([[NSFileHandle fileHandleWithStandardInput] readDataToEndOfFile]);
    NSString *site=@"https://login.example.org";
    NSString *url=[site stringByAppendingString:@"/sign-in"];
    assert([KTOrigin(@"https://LOGIN.example.org:443/",YES) isEqual:site]);
    assert(!KTOrigin(url,YES));
    for (NSString *bad in @[@"https://bad.test@real.test", @"http://example.org", @"https://127.0.0.1",
                           @"https://example.org:8443", @"https://a%40b.test", @"https://example.org.",
                           @"https://xn--g6w.example.org",@"https://bad.test\\\\@real.test", @"app", @"", @"https://localhost"])
        assert(!KTOrigin(bad,NO));
    NSData *pwd=utf8(input[@"password"]);
    NSData *master=derive(pwd,utf8(input[@"email"]),600000);
    assert([[derive(master,pwd,1) base64EncodedStringWithOptions:0] isEqual:input[@"proof"]]);
    NSData *key=decrypt(wrappingKey(master),input[@"wrapped"]);
    assert(key.length==64);
    NSDictionary *row=input[@"item"];
    KTCandidate *match=candidate(row,key,url);
    assert([match.username isEqual:input[@"user"]]);
    assert([match.approvedPassword isEqual:input[@"secret"]]);
    [match invalidate];
    assert(!match.approvedPassword);
    assert(!candidate(row,key,@"https://example.org"));
    assert(!candidate(row,key,@"http://login.example.org"));
    assert(!candidate(row,key,@"https://login.example.org.evil.test"));
    NSMutableDictionary *record=[row mutableCopy], *login=[row[@"login"] mutableCopy];
    record[@"login"]=login;
    NSMutableDictionary *uri=[login[@"uris"][0] mutableCopy];
    login[@"uris"]=@[uri];
    uri[@"match"]=@3;
    assert(candidate(record,key,url));
    assert(!candidate(record,key,site));
    for (id mode in @[@4,@5,@YES,@99,@"0"]) {
        uri[@"match"]=mode;
        assert(!candidate(record,key,url));
    }
    uri[@"match"]=@0;
    record[@"reprompt"]=@1;
    assert(!candidate(record,key,url));
    record[@"reprompt"]=@0;
    uri[@"uriChecksum"]=login[@"password"];
    assert(!candidate(record,key,url));
    [uri removeObjectForKey:@"uriChecksum"];
    assert(!candidate(record,key,url));
    NSMutableString *s=[input[@"wrapped"] mutableCopy];
    [s replaceCharactersInRange:NSMakeRange(2,1) withString:[s characterAtIndex:2]=='A'?@"B":@"A"];
    assert(!decrypt(wrappingKey(master),s));
 }
 return 0;
}
`,
  )
  execFileSync(
    'xcrun',
    [
      '--sdk',
      'macosx',
      'clang',
      '-fobjc-arc',
      '-fblocks',
      '-I',
      src,
      '-framework',
      'Foundation',
      input,
      '-o',
      bin,
    ],
    { stdio: 'inherit' },
  )
  const password = crypto.randomUUID() + '-テスト',
    email = 'autofill@example.org'
  const { hash, wrap } = await identity(email, password)
  const owner = random(64),
    itemKey = random(64)
  const user = 'demo@example.org',
    secret = crypto.randomUUID()
  const item = await transform(
    itemKey,
    {
      type: 1,
      organizationId: null,
      deletedDate: null,
      viewPassword: true,
      reprompt: 0,
      login: {
        username: user,
        password: secret,
        uris: [{ uri: 'https://login.example.org/sign-in', match: 1 }],
      },
    },
    false,
  )
  item.key = await seal(owner, itemKey)
  const fixture = { email, password, user, secret, item, proof: hash, wrapped: await seal(wrap, owner) }
  execFileSync(bin, [], { input: JSON.stringify(fixture) })
  console.log(
    'iOS SDK syntax, strict origin checks and WebCrypto → CommonCrypto synthetic login round-trip passed',
  )
} finally {
  rmSync(directory, { recursive: true, force: true })
}
