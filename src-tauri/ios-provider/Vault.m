#import "Vault.h"
#import <CommonCrypto/CommonCrypto.h>
#import <CommonCrypto/CommonKeyDerivation.h>
#import <string.h>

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

@implementation KTCandidate {
    NSMutableData *_key;
    NSString *_wrapped;
}
- (instancetype)initWithUser:(NSString *)user key:(NSData *)key wrapped:(NSString *)wrapped {
    if ((self=[super init])) {
        _username = [user copy];
        _key = [key mutableCopy];
        _wrapped = [wrapped copy];
    }
    return self;
}
- (NSString *)approvedPassword { return readText(_key,_wrapped); }
- (void)invalidate { clear(_key); _key=nil; _wrapped=nil; }
- (void)dealloc { clear(_key); }
@end

static KTCandidate *candidate(NSDictionary *item, NSData *owner, NSString *destination) {
    if (![item isKindOfClass:NSDictionary.class] || ![item[@"type"] isEqual:@1] ||
        ![item[@"reprompt"] isEqual:@0] || item[@"organizationId"] != NSNull.null ||
        item[@"deletedDate"] != NSNull.null || item[@"viewPassword"] != (__bridge id)kCFBooleanTrue ||
        item[@"organizationUseTotp"] != (__bridge id)kCFBooleanFalse ||
        ![item[@"collectionIds"] isKindOfClass:NSArray.class] || [item[@"collectionIds"] count] ||
        CFGetTypeID((__bridge CFTypeRef)item[@"type"]) == CFBooleanGetTypeID() ||
        CFGetTypeID((__bridge CFTypeRef)item[@"reprompt"]) == CFBooleanGetTypeID()) return nil;
    NSDictionary *login = item[@"login"];
    if (![login isKindOfClass:NSDictionary.class] || ![login[@"uris"] isKindOfClass:NSArray.class] ||
        ![login[@"password"] isKindOfClass:NSString.class]) return nil;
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
            result = [[KTCandidate alloc] initWithUser:name key:key wrapped:login[@"password"]];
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
                            email:(NSString *)email password:(NSString *)password code:(NSString *)code {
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
        KTCandidate *match=candidate(item,key,destination);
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
        password:(NSString *)password code:(NSString *)code
      completion:(void (^)(NSArray<KTCandidate *> *))completion {
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED,0), ^{
        @autoreleasepool {
            NSArray *result=[self fetch:server destination:destination email:email password:password code:code];
            dispatch_async(dispatch_get_main_queue(), ^{
                [self deliver:result completion:completion];
            });
        }
    });
}
@end
