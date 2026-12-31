// macOS only. No device, keychain, server or signing credentials are involved.
import { createHash } from 'node:crypto'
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
    '-Werror=implicit-retain-self',
    '-target',
    arch + '-apple-ios16.0-simulator',
    '-isysroot',
    sdk,
    join(src, 'Provider.m'),
    join(src, 'Passkeys.m'),
    join(src, 'PasskeyData.m'),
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
#import "RequestWindow.h"
#import "PasskeyData.m"
#include <assert.h>
int main(void) {
 @autoreleasepool {
    NSDictionary *input=json([[NSFileHandle fileHandleWithStandardInput] readDataToEndOfFile]);
    // Synthetic byte-layout fixtures only. No Security, LAContext, OS requests or private keys.
    NSString *rp=@"login.example.org";
    for(NSString *bad in @[@"https://login.example.org",@"example.org:443",@"127.0.0.1",
                            @"LOGIN.example.org",@"login.example.org.",@"xn--bad.example",@"localhost"])
        assert(!KTValidRP(bad));
    assert(KTValidRP(rp));
    NSData *cred=[NSMutableData dataWithLength:32];
    NSData *hash=[[NSData alloc] initWithBase64EncodedString:input[@"hash"] options:0];
    NSData *point=[[NSData alloc] initWithBase64EncodedString:input[@"point"] options:0];
    assert(![KTApplicationTag(rp,cred) isEqual:KTApplicationTag(@"elsewhere.example",cred)]);
    assert(KTAllowedCredential(@[],cred));
    assert(KTAllowedCredential(@[cred],cred));
    assert(!KTAllowedCredential(nil,cred));
    assert(!KTAllowedCredential(@[hash],cred));
    assert(!KTValidHandle([NSData data]));
    assert(!KTValidHandle([NSMutableData dataWithLength:65]));
    assert(!KTValidName(@"line\\nline"));
    assert(!KTSignedMessage(rp,[NSData data]));
    assert(!KTNoneAttestation(rp,cred,hash));
    assert(!KTNoneAttestation(rp,[NSData data],point));
    assert([[KTSignedMessage(rp,hash) base64EncodedStringWithOptions:0] isEqual:input[@"assertion"]]);
    assert([[KTNoneAttestation(rp,cred,point) base64EncodedStringWithOptions:0] isEqual:input[@"attestation"]]);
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
    for (NSDictionary *flags in @[@{@"viewPassword":@1},@{@"reprompt":@NO},@{@"type":@YES},
        @{@"collectionIds":@[@"shared"]},@{@"collectionIds":@"invalid"},@{@"organizationUseTotp":@YES}]) {
        NSMutableDictionary *restricted=[row mutableCopy];
        [restricted addEntriesFromDictionary:flags];
        assert(!candidate(restricted,key,url,NO));
        assert(!candidate(restricted,key,url,YES));
    }
    assert(KTWithinRequest(100,1000,189.9,1089.9));
    assert(!KTWithinRequest(100,1000,190,1089.9));
    assert(!KTWithinRequest(100,1000,101,1090));
    assert(!KTWithinRequest(100,1000,101,999));
    assert(!KTCanDeliverCode(58,59,60));
    assert(!KTCanDeliverCode(58,57,60));
    assert(KTCanDeliverCode(58,58.99,60));
    NSTimeInterval expires=0;
    KTCandidate *codeItem=candidate(row,key,url,YES);
    assert(codeItem && !codeItem.approvedPassword);
    assert([[codeItem approvedCodeAt:59 expires:&expires] isEqual:@"287082"] && expires==60);
    [codeItem invalidate];
    assert(![codeItem approvedCodeAt:59 expires:&expires]);
    assert(!candidate(row,key,@"https://example.org",YES));
    assert(!candidate(row,key,@"http://login.example.org",YES));
    NSMutableDictionary *withoutPassword=[row mutableCopy];
    NSMutableDictionary *otpLogin=[row[@"login"] mutableCopy];
    [otpLogin removeObjectForKey:@"password"];
    withoutPassword[@"login"]=otpLogin;
    assert(!candidate(withoutPassword,key,url,NO));
    assert(candidate(withoutPassword,key,url,YES));
    [otpLogin removeObjectForKey:@"totp"];
    assert(!candidate(withoutPassword,key,url,YES));
    for (NSString *bad in @[@"A",@"MZ",@"A=BC",@"otpauth://hotp/x?secret=MY",
      @"otpauth://totp/x?secret=MY&secret=MY",@"otpauth://totp/x?secret=MY&digits=9",
      @"otpauth://totp/x?secret=MY&period=0",@"otpauth://totp/x?secret=MY&algorithm=bad"])
        assert(!timeCode(bad,59,&expires));
    assert([timeCode(@"otpauth://totp/x?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&algorithm=SHA1&digits=8",59,&expires) isEqual:@"94287082"] && expires==60);
    assert([timeCode(@"otpauth://totp/x?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZA&algorithm=SHA256&digits=8",59,&expires) isEqual:@"46119246"] && expires==60);
    assert([timeCode(@"otpauth://totp/x?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNA&algorithm=SHA512&digits=8",59,&expires) isEqual:@"90693936"] && expires==60);
    KTCandidate *match=candidate(row,key,url,NO);
    assert(![match approvedCodeAt:59 expires:&expires]);
    assert([match.username isEqual:input[@"user"]]);
    assert([match.approvedPassword isEqual:input[@"secret"]]);
    KTVault *canceled=[KTVault new];
    KTCandidate *pending=candidate(row,key,url,NO);
    assert(pending && [pending.approvedPassword isEqual:input[@"secret"]]);
    [canceled cancel];
    [canceled deliver:@[pending] completion:^(NSArray *items){assert(0); }];
    assert(!pending.approvedPassword);
    __block BOOL delivered=NO;
    [[KTVault new] deliver:@[match] completion:^(NSArray *items){delivered=items.firstObject==match;}];
    assert(delivered);
    [match invalidate];
    assert(!match.approvedPassword);
    assert(!candidate(row,key,@"https://example.org",NO));
    assert(!candidate(row,key,@"http://login.example.org",NO));
    assert(!candidate(row,key,@"https://login.example.org.evil.test",NO));
    NSMutableDictionary *record=[row mutableCopy], *login=[row[@"login"] mutableCopy];
    record[@"login"]=login;
    NSMutableDictionary *uri=[login[@"uris"][0] mutableCopy];
    login[@"uris"]=@[uri];
    uri[@"match"]=@3;
    assert(candidate(record,key,url,NO));
    assert(!candidate(record,key,site,NO));
    for (id mode in @[@4,@5,@YES,@99,@"0"]) {
        uri[@"match"]=mode;
        assert(!candidate(record,key,url,NO));
    }
    uri[@"match"]=@0;
    record[@"reprompt"]=@1;
    assert(!candidate(record,key,url,NO));
    record[@"reprompt"]=@0;
    uri[@"uriChecksum"]=login[@"password"];
    assert(!candidate(record,key,url,NO));
    [uri removeObjectForKey:@"uriChecksum"];
    assert(!candidate(record,key,url,NO));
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
      collectionIds: [],
      organizationUseTotp: false,
      deletedDate: null,
      viewPassword: true,
      reprompt: 0,
      login: {
        username: user,
        totp: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',
        password: secret,
        uris: [{ uri: 'https://login.example.org/sign-in', match: 1 }],
      },
    },
    false,
  )
  item.key = await seal(owner, itemKey)
  const fixture = { email, password, user, secret, item, proof: hash, wrapped: await seal(wrap, owner) }
  const rpHash = createHash('sha256').update('login.example.org').digest()
  const clientHash = Buffer.alloc(32, 0x71),
    x = Buffer.alloc(32, 0x12),
    y = Buffer.alloc(32, 0x34)
  const hex = (value) => Buffer.from(value, 'hex')
  const b64 = (...parts) => Buffer.concat(parts).toString('base64')
  fixture.hash = b64(clientHash)
  fixture.point = b64(hex('04'), x, y)
  fixture.assertion = b64(rpHash, hex('0500000000'), clientHash)
  fixture.attestation = b64(
    hex('a363666d74646e6f6e656761747453746d74a068617574684461746158a4'),
    rpHash,
    hex('4500000000'),
    Buffer.alloc(16),
    hex('0020'),
    Buffer.alloc(32),
    hex('a5010203262001215820'),
    x,
    hex('225820'),
    y,
  )
  execFileSync(bin, [], { input: JSON.stringify(fixture) })
  console.log('Synthetic WebAuthn ES256 layout, RP scoping and credential allow-list checks passed')
  console.log(
    'iOS SDK syntax, strict origin checks and WebCrypto → CommonCrypto synthetic login round-trip passed',
  )
} finally {
  rmSync(directory, { recursive: true, force: true })
}
