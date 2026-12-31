#import "Vault.h"
#import <CommonCrypto/CommonCrypto.h>
#import <CommonCrypto/CommonKeyDerivation.h>
#import <string.h>
#import <math.h>

static NSData *utf8(NSString *s) { return [s dataUsingEncoding:NSUTF8StringEncoding]; }

NSString *KTOrigin(NSString *value, BOOL rootOnly) {
    if (![value isKindOfClass:NSString.class] || value.length > 4096 ||
        ![value hasPrefix:@"https://"] || [value containsString:@"\\"] ||
        [value rangeOfCharacterFromSet:NSCharacterSet.whitespaceAndNewlineCharacterSet].location != NSNotFound ||
        [value rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location != NSNotFound) return nil;
    // Parse the authority strictly before asking Foundation to normalize anything.
    NSString *authority = [[value substringFromIndex:8] componentsSeparatedByCharactersInSet:
                           [NSCharacterSet characterSetWithCharactersInString:@"/?#"]].firstObject;
    if (![authority canBeConvertedToEncoding:NSASCIIStringEncoding]) return nil;
    NSString *host = authority.lowercaseString;
    if ([host hasSuffix:@":443"]) host = [host substringToIndex:host.length-4];
    if (!host.length || host.length > 253) return nil;
    NSArray<NSString *> *labels = [host componentsSeparatedByString:@"."];
    if (labels.count < 2 || labels.lastObject.length < 2) return nil;
    NSCharacterSet *invalid = [[NSCharacterSet characterSetWithCharactersInString:
                                @"abcdefghijklmnopqrstuvwxyz0123456789-"] invertedSet];
    for (NSString *label in labels)
        if (label.length == 0 || label.length > 63 || [label hasPrefix:@"-"] ||
            [label hasSuffix:@"-"] || [label hasPrefix:@"xn--"] ||
            [label rangeOfCharacterFromSet:invalid].location != NSNotFound) return nil;
    if ([labels.lastObject rangeOfCharacterFromSet:[[NSCharacterSet characterSetWithCharactersInString:
             @"abcdefghijklmnopqrstuvwxyz"] invertedSet]].location != NSNotFound) return nil;
    NSURLComponents *url = [NSURLComponents componentsWithString:value];
    if (url.user || url.password || ![url.host.lowercaseString isEqualToString:host] ||
        (url.port && url.port.integerValue != 443)) return nil;
    if (rootOnly && (url.query || url.fragment || (url.path.length && ![url.path isEqual:@"/"]))) return nil;
    return [@"https://" stringByAppendingString:host];
}

static NSMutableData *derive(NSData *secret, NSData *salt, uint32_t rounds) {
    if (!secret.length || !salt.length) return nil;
    NSMutableData *output = [NSMutableData dataWithLength:32];
    int status = CCKeyDerivationPBKDF(kCCPBKDF2, secret.bytes, secret.length,
        salt.bytes, salt.length, kCCPRFHmacAlgSHA256, rounds, output.mutableBytes, output.length);
    return status == kCCSuccess ? output : nil;
}

static void clear(NSMutableData *bytes) { [bytes resetBytesInRange:NSMakeRange(0,bytes.length)]; }

// KeyTomo's PBKDF2 profile and EncString 2, matching ui/crypto.js.
static NSMutableData *wrappingKey(NSData *master) {
    if (master.length != 32) return nil;
    NSMutableData *result = [NSMutableData dataWithLength:64];
    CCHmac(kCCHmacAlgSHA256, master.bytes, 32, "enc\x01", 4, result.mutableBytes);
    CCHmac(kCCHmacAlgSHA256, master.bytes, 32, "mac\x01", 4, (uint8_t *)result.mutableBytes+32);
    return result;
}

static NSMutableData *decrypt(NSData *key, NSString *value) {
    if (key.length != 64 || ![value isKindOfClass:NSString.class] ||
        ![value hasPrefix:@"2."] || value.length > 262144) return nil;
    NSArray *parts = [[value substringFromIndex:2] componentsSeparatedByString:@"|"];
    if (parts.count != 3) return nil;
    NSData *iv = [[NSData alloc] initWithBase64EncodedString:parts[0] options:0];
    NSData *ct = [[NSData alloc] initWithBase64EncodedString:parts[1] options:0];
    NSData *tag = [[NSData alloc] initWithBase64EncodedString:parts[2] options:0];
    if (iv.length != 16 || !ct.length || ct.length%16 || tag.length != 32) return nil;
    NSMutableData *authenticated = [iv mutableCopy];
    [authenticated appendData:ct];
    uint8_t mac[CC_SHA256_DIGEST_LENGTH];
    CCHmac(kCCHmacAlgSHA256,(const uint8_t *)key.bytes+32,32,authenticated.bytes,authenticated.length,mac);
    if (timingsafe_bcmp(mac,tag.bytes,sizeof(mac))) return nil;
    NSMutableData *out = [NSMutableData dataWithLength:ct.length];
    size_t written = 0;
    if (CCCrypt(kCCDecrypt,kCCAlgorithmAES,kCCOptionPKCS7Padding,key.bytes,32,iv.bytes,ct.bytes,ct.length,
                out.mutableBytes,out.length,&written) != kCCSuccess) { clear(out); return nil; }
    out.length = written;
    return out;
}

static NSString *readText(NSData *key, NSString *value) {
    NSMutableData *bytes = decrypt(key,value);
    if (!bytes) return nil;
    NSString *text = [[NSString alloc] initWithData:bytes encoding:NSUTF8StringEncoding];
    clear(bytes);
    return text;
}

static BOOL matches(NSDictionary *entry, NSData *key, NSString *destination) {
    if (![entry isKindOfClass:NSDictionary.class]) return NO;
    id mode = entry[@"match"];
    if (mode && mode != NSNull.null && (![mode isKindOfClass:NSNumber.class] ||
        CFGetTypeID((__bridge CFTypeRef)mode)==CFBooleanGetTypeID() ||
        ![@[@0,@1,@2,@3] containsObject:mode])) return NO;
    NSString *uri = readText(key,entry[@"uri"]);
    NSString *origin = KTOrigin(uri,NO);
    if (!origin || ![origin isEqual:KTOrigin(destination,NO)]) return NO;
    if (mode && mode != NSNull.null && [mode integerValue] >= 2 && ![uri isEqual:destination]) return NO;
    // Require the encrypted checksum, even for legacy items. Re-save in KeyTomo if absent.
    NSData *data = utf8(uri);
    uint8_t hash[CC_SHA256_DIGEST_LENGTH];
    CC_SHA256(data.bytes,(CC_LONG)data.length,hash);
    NSString *checksum = [[NSData dataWithBytes:hash length:sizeof(hash)] base64EncodedStringWithOptions:0];
    return [checksum isEqual:readText(key,entry[@"uriChecksum"])];
}

// RFC 6238. This runs only after a separate user confirmation. A request
// for a code never gets a password, and a password request never gets a seed.
static NSString *timeCode(NSString *input, NSTimeInterval now, NSTimeInterval *until) {
    if (!input.length || input.length>4096 || !isfinite(now) || now<0 || now>253402300799.0) return nil;
    NSString *secret=input;
    NSUInteger period=30, digits=6;
    CCHmacAlgorithm algorithm=kCCHmacAlgSHA1;
    size_t length=CC_SHA1_DIGEST_LENGTH;
    if ([input.lowercaseString hasPrefix:@"otpauth:"]) {
        NSURLComponents *uri=[NSURLComponents componentsWithString:input];
        if (![uri.host.lowercaseString isEqual:@"totp"] || uri.user || uri.password || uri.port || uri.fragment) return nil;
        NSMutableDictionary *params=[NSMutableDictionary dictionary];
        for (NSURLQueryItem *pair in uri.queryItems) {
            if (![@[@"secret",@"period",@"digits",@"algorithm"] containsObject:pair.name]) continue;
            if (params[pair.name] || !pair.value.length) return nil;
            params[pair.name]=pair.value;
        }
        secret=params[@"secret"];
        if (!secret.length) return nil;
        NSString *hash=[params[@"algorithm"] uppercaseString] ?: @"SHA1";
        if ([hash isEqual:@"SHA256"]) {algorithm=kCCHmacAlgSHA256;length=CC_SHA256_DIGEST_LENGTH;}
        else if ([hash isEqual:@"SHA512"]) {algorithm=kCCHmacAlgSHA512;length=CC_SHA512_DIGEST_LENGTH;}
        else if (![hash isEqual:@"SHA1"]) return nil;
        NSString *interval=params[@"period"] ?: @"30", *count=params[@"digits"] ?: @"6";
        if (![@[@"6",@"7",@"8"] containsObject:count] || interval.length>5 ||
            [interval rangeOfCharacterFromSet:[[NSCharacterSet characterSetWithCharactersInString:@"0123456789"] invertedSet]].location!=NSNotFound)
            return nil;
        digits=count.integerValue;
        period=interval.integerValue;
        if (!period || period>86400) return nil;
    }
    NSMutableData *raw=[NSMutableData dataWithCapacity:(secret.length*5)/8];
    NSMutableData *digest=[NSMutableData dataWithLength:CC_SHA512_DIGEST_LENGTH];
    uint8_t *mac=digest.mutableBytes;
    @try {
        unsigned int buffer=0, bits=0, symbols=0, padding=0;
        for (NSUInteger i=0;i<secret.length;i++) {
            unichar c=[secret characterAtIndex:i];
            if ([NSCharacterSet.whitespaceAndNewlineCharacterSet characterIsMember:c]) continue;
            if (c=='=') {padding++; continue;}
            if (padding) return nil;
            if (c>='a' && c<='z') c-='a'-'A';
            unsigned int n;
            if (c>='A' && c<='Z') n=c-'A';
            else if (c>='2' && c<='7') n=c-'2'+26;
            else return nil;
            symbols++;
            buffer=(buffer<<5)|n;
            bits+=5;
            if (bits>=8) {
                bits-=8;
                uint8_t value=(uint8_t)(buffer>>bits);
                [raw appendBytes:&value length:1];
                buffer&=(1U<<bits)-1;
            }
        }
        if (!raw.length || bits>=5 || buffer || (padding && (padding>6 || (symbols+padding)%8))) return nil;
        uint64_t step=(uint64_t)now/period;
        uint64_t counter=CFSwapInt64HostToBig(step);
        CCHmac(algorithm,raw.bytes,raw.length,&counter,sizeof(counter),mac);
        const uint8_t *p=mac+(mac[length-1]&15);
        uint32_t value=((uint32_t)(p[0]&127)<<24) | ((uint32_t)p[1]<<16) | ((uint32_t)p[2]<<8) | p[3];
        if (until) *until=(step+1)*period;
        unsigned int modulus=digits==8 ? 100000000 : digits==7 ? 10000000 : 1000000;
        return [NSString stringWithFormat:@"%0*u",(int)digits,value%modulus];
    } @finally {
        clear(raw);
        clear(digest);
    }
}

@implementation KTCandidate {
    BOOL _oneTime;
    NSMutableData *_key;
    NSString *_wrapped;
}
- (instancetype)initWithUser:(NSString *)user key:(NSData *)key wrapped:(NSString *)wrapped oneTime:(BOOL)oneTime {
    if ((self=[super init])) {
        _oneTime=oneTime;
        _username = [user copy];
        _key = [key mutableCopy];
        _wrapped = [wrapped copy];
    }
    return self;
}
- (NSString *)approvedPassword { return _oneTime ? nil : readText(_key,_wrapped); }
- (NSString *)approvedCodeAt:(NSTimeInterval)now expires:(NSTimeInterval *)expires {
    if (!_oneTime || !_key || !_wrapped) return nil;
    @autoreleasepool { return timeCode(readText(_key,_wrapped),now,expires); }
}
- (void)invalidate { clear(_key); _key=nil; _wrapped=nil; }
- (void)dealloc { clear(_key); }
@end

static KTCandidate *candidate(NSDictionary *item, NSData *owner, NSString *destination, BOOL oneTime) {
    if (![item isKindOfClass:NSDictionary.class] || ![item[@"type"] isEqual:@1] ||
        ![item[@"reprompt"] isEqual:@0] || item[@"organizationId"] != NSNull.null ||
        item[@"deletedDate"] != NSNull.null || item[@"viewPassword"] != (__bridge id)kCFBooleanTrue ||
        item[@"organizationUseTotp"] != (__bridge id)kCFBooleanFalse ||
        ![item[@"collectionIds"] isKindOfClass:NSArray.class] || [item[@"collectionIds"] count] ||
        CFGetTypeID((__bridge CFTypeRef)item[@"type"]) == CFBooleanGetTypeID() ||
        CFGetTypeID((__bridge CFTypeRef)item[@"reprompt"]) == CFBooleanGetTypeID()) return nil;
    NSDictionary *login = item[@"login"];
    if (![login isKindOfClass:NSDictionary.class] || ![login[@"uris"] isKindOfClass:NSArray.class] ||
        ![login[oneTime ? @"totp" : @"password"] isKindOfClass:NSString.class]) return nil;
    // Require item keys so an unrelated item cannot accidentally supply a URL.
    NSMutableData *key = decrypt(owner,item[@"key"]);
    if (key.length != 64) {clear(key); return nil;}
    KTCandidate *result = nil;
    for (NSDictionary *uri in login[@"uris"]) {
        if (!matches(uri,key,destination)) continue;
        NSString *name = readText(key,login[@"username"]);
        if (name.length && name.length<=256 && [name rangeOfCharacterFromSet:
            NSCharacterSet.controlCharacterSet].location==NSNotFound &&
            [name rangeOfCharacterFromSet:NSCharacterSet.newlineCharacterSet].location==NSNotFound)
            result = [[KTCandidate alloc] initWithUser:name key:key wrapped:login[oneTime ? @"totp" : @"password"] oneTime:oneTime];
        break;
    }
    clear(key);
    return result;
}

// Each fetch has an independent ephemeral session, serial delegate queue and
// bounded response. No redirects, trust overrides, cookies or credential stores.
@interface KTVault ()
- (BOOL)start:(NSURLSessionTask *)task;
@end

@interface KTRequest : NSObject <NSURLSessionDataDelegate>
@end
@implementation KTRequest {
    NSMutableData *_bytes;
    dispatch_semaphore_t _done;
    BOOL _success;
}
- (NSData *)perform:(NSURLRequest *)request owner:(KTVault *)owner {
    NSURLSessionConfiguration *configuration = NSURLSessionConfiguration.ephemeralSessionConfiguration;
    configuration.URLCache = nil;
    configuration.URLCredentialStorage = nil;
    configuration.HTTPCookieStorage = nil;
    configuration.HTTPShouldSetCookies = NO;
    configuration.timeoutIntervalForRequest = 12;
    configuration.timeoutIntervalForResource = 18;
    configuration.requestCachePolicy = NSURLRequestReloadIgnoringLocalCacheData;
    _bytes = [NSMutableData data];
    _done = dispatch_semaphore_create(0);
    NSURLSession *session = [NSURLSession sessionWithConfiguration:configuration delegate:self delegateQueue:nil];
    NSURLSessionDataTask *task = [session dataTaskWithRequest:request];
    if ([owner start:task]) {
        if (!dispatch_semaphore_wait(_done,dispatch_time(DISPATCH_TIME_NOW,20*NSEC_PER_SEC)) && _success) {
            [session finishTasksAndInvalidate];
            return [_bytes copy];
        }
    }
    [session invalidateAndCancel];
    return nil;
}
- (void)URLSession:(NSURLSession *)session task:(NSURLSessionTask *)task
willPerformHTTPRedirection:(NSHTTPURLResponse *)response newRequest:(NSURLRequest *)request
 completionHandler:(void (^)(NSURLRequest *))completionHandler {
    completionHandler(nil);
}
- (void)URLSession:(NSURLSession *)session dataTask:(NSURLSessionDataTask *)task
didReceiveResponse:(NSURLResponse *)response completionHandler:(void (^)(NSURLSessionResponseDisposition))completionHandler {
    BOOL ok = [response isKindOfClass:NSHTTPURLResponse.class] &&
              ((NSHTTPURLResponse *)response).statusCode == 200 &&
              [response.URL isEqual:task.originalRequest.URL] &&
              response.expectedContentLength <= 2097152;
    completionHandler(ok ? NSURLSessionResponseAllow : NSURLSessionResponseCancel);
}
- (void)URLSession:(NSURLSession *)session dataTask:(NSURLSessionDataTask *)task didReceiveData:(NSData *)data {
    if (_bytes.length + data.length > 2097152) [task cancel];
    else [_bytes appendData:data];
}
- (void)URLSession:(NSURLSession *)session task:(NSURLSessionTask *)task didCompleteWithError:(NSError *)error {
    _success = !error && [task.response isKindOfClass:NSHTTPURLResponse.class] &&
               ((NSHTTPURLResponse *)task.response).statusCode==200;
    dispatch_semaphore_signal(_done);
}
@end

static NSDictionary *json(NSData *bytes) {
    if (!bytes) return nil;
    id result = [NSJSONSerialization JSONObjectWithData:bytes options:0 error:NULL];
    return [result isKindOfClass:NSDictionary.class] ? result : nil;
}
static NSMutableURLRequest *makeRequest(NSString *root, NSString *path, NSString *token) {
    NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:[NSURL URLWithString:
                                       [root stringByAppendingString:path]]];
    [request setValue:@"no-store" forHTTPHeaderField:@"Cache-Control"];
    if (token) [request setValue:[@"Bearer " stringByAppendingString:token] forHTTPHeaderField:@"Authorization"];
    return request;
}

@implementation KTVault {
    BOOL _cancelled;
    NSURLSessionTask *_active;
}
- (BOOL)start:(NSURLSessionTask *)task {
    @synchronized(self) {
        if (_cancelled) return NO;
        _active=task;
        [task resume];
        return YES;
    }
}
- (void)cancel {
    @synchronized(self) {
        _cancelled=YES;
        [_active cancel];
        _active=nil;
    }
}
- (NSArray<KTCandidate *> *)fetch:(NSString *)server destination:(NSString *)destination
                            email:(NSString *)email password:(NSString *)password code:(NSString *)code oneTime:(BOOL)oneTime {
    if (!KTOrigin(server,YES) || !KTOrigin(destination,NO) || !password.length || !email.length) return nil;
    NSMutableData *raw = [utf8(password) mutableCopy];
    NSMutableData *master = derive(raw,utf8(email),600000);
    NSMutableData *proof = derive(master,raw,1);
    clear(raw);
    NSMutableData *wrap = wrappingKey(master);
    clear(master);
    if (!wrap || !proof) { clear(wrap); clear(proof); return nil; }
    NSMutableArray *fields = [NSMutableArray array];
    NSDictionary *values = @{@"client_id":@"mobile", @"grant_type":@"password",
        @"username":email, @"password":[proof base64EncodedStringWithOptions:0],
        @"deviceIdentifier":NSUUID.UUID.UUIDString, @"deviceName":@"KeyTomo AutoFill",
        @"deviceType":@"1", @"twoFactorProvider":@"0", @"twoFactorToken":code ?: @""};
    clear(proof);
    for (NSString *field in values) [fields addObject:[NSURLQueryItem queryItemWithName:field value:values[field]]];
    NSURLComponents *form = [NSURLComponents new];
    form.queryItems=fields;
    NSMutableURLRequest *request=makeRequest(server,@"/identity/connect/token",nil);
    request.HTTPMethod=@"POST";
    request.HTTPBody=utf8([form.percentEncodedQuery stringByReplacingOccurrencesOfString:@"+" withString:@"%2B"]);
    [request setValue:@"application/x-www-form-urlencoded" forHTTPHeaderField:@"Content-Type"];
    NSDictionary *auth=json([[KTRequest new] perform:request owner:self]);
    NSString *token=auth[@"access_token"];
    if (![token isKindOfClass:NSString.class] || !token.length || token.length>8192 ||
        [token rangeOfCharacterFromSet:[[NSCharacterSet characterSetWithCharactersInString:
          @"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_."] invertedSet]].location!=NSNotFound) {
        clear(wrap);
        return nil;
    }
    NSMutableData *key=decrypt(wrap,auth[@"Key"]);
    clear(wrap);
    NSData *encrypted=nil;
    if (key.length==64)
        encrypted=[[KTRequest new] perform:makeRequest(server,@"/v1/items",token) owner:self];
    // Release server access before showing the chooser, including after cancellation.
    NSMutableURLRequest *logout=makeRequest(server,@"/v1/logout",token);
    logout.HTTPMethod=@"POST";
    [[KTRequest new] perform:logout owner:[KTVault new]];
    NSArray *rows=json(encrypted)[@"data"];
    if (![rows isKindOfClass:NSArray.class] || rows.count>2000) { clear(key); return nil; }
    NSMutableArray *result=[NSMutableArray array];
    for (NSDictionary *item in rows) @autoreleasepool {
        KTCandidate *match=candidate(item,key,destination,oneTime);
        if (match) [result addObject:match];
    }
    clear(key);
    return result;
}
// Deliver on the main queue. Cancellation may have happened after the
// network request completed but before the selection UI could receive it.
- (void)deliver:(NSArray<KTCandidate *> *)result completion:(void (^)(NSArray<KTCandidate *> *))completion {
    @synchronized(self) {
        _active=nil;
        if (_cancelled) {
            for (KTCandidate *item in result) [item invalidate];
            return;
        }
        completion(result);
    }
}
- (void)loadFrom:(NSString *)server destination:(NSString *)destination email:(NSString *)email
        password:(NSString *)password code:(NSString *)code oneTime:(BOOL)oneTime
      completion:(void (^)(NSArray<KTCandidate *> *))completion {
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED,0), ^{
        @autoreleasepool {
            NSArray *result=[self fetch:server destination:destination email:email password:password code:code oneTime:oneTime];
            dispatch_async(dispatch_get_main_queue(), ^{
                [self deliver:result completion:completion];
            });
        }
    });
}
@end
