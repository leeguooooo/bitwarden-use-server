// Only a random wrapping key ever reaches Keychain. No network data or vault contents.
#import <Foundation/Foundation.h>
#import <LocalAuthentication/LocalAuthentication.h>
#import <Security/Security.h>

static NSMutableDictionary *query(void) {
    return [@{
        (__bridge id)kSecClass: (__bridge id)kSecClassGenericPassword,
        (__bridge id)kSecAttrService: @"com.leeguooooo.bwupreview.touch.v1",
        (__bridge id)kSecAttrAccount: @"session",
        (__bridge id)kSecUseDataProtectionKeychain: @YES,
        (__bridge id)kSecAttrSynchronizable: @NO
    } mutableCopy];
}

static OSStatus removeKey(void) {
    OSStatus status = SecItemDelete((__bridge CFDictionaryRef)query());
    return status == errSecItemNotFound ? errSecSuccess : status;
}

static OSStatus createKey(void) {
    SecAccessControlRef acl = SecAccessControlCreateWithFlags(
        NULL, kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
        kSecAccessControlBiometryCurrentSet, NULL);
    if (!acl) return errSecNotAvailable;
    NSMutableDictionary *item = query();
    item[(__bridge id)kSecAttrAccessControl] = CFBridgingRelease(acl);
    NSMutableData *secret = [NSMutableData dataWithLength:32];
    OSStatus status = SecRandomCopyBytes(kSecRandomDefault, secret.length, secret.mutableBytes);
    if (status == errSecSuccess) status = removeKey();
    if (status == errSecSuccess) {
        item[(__bridge id)kSecValueData] = secret;
        status = SecItemAdd((__bridge CFDictionaryRef)item, NULL);
    }
    [secret resetBytesInRange:NSMakeRange(0, secret.length)];
    return status;
}

// Called on a worker thread. A fresh context requires a new Touch ID prompt.
int32_t keytuft_device_key(int32_t operation, int32_t language, unsigned char output[32]) {
    @autoreleasepool {
        if (operation == 0) return removeKey();
        LAContext *context = [LAContext new];
        context.localizedFallbackTitle = @"";
        if (language == 0) {
            NSString *preferred = NSLocale.preferredLanguages.firstObject;
            if ([preferred hasPrefix:@"zh"]) language = 1;
            if ([preferred hasPrefix:@"ja"]) language = 2;
        }
        context.localizedReason = language == 1 ? @"验证 Touch ID 以解锁 KeyTomo 当前会话" :
            language == 2 ? @"Touch ID でキートモのロックを解除" :
            @"Unlock this KeyTomo session with Touch ID";
        context.touchIDAuthenticationAllowableReuseDuration = 0;
        if (![context canEvaluatePolicy:LAPolicyDeviceOwnerAuthenticationWithBiometrics error:NULL] ||
            context.biometryType != LABiometryTypeTouchID) return errSecNotAvailable;
        if (operation == 1) {
            OSStatus status = createKey();
            if (status != errSecSuccess) return status;
        }
        NSMutableDictionary *request = query();
        request[(__bridge id)kSecReturnData] = @YES;
        request[(__bridge id)kSecUseAuthenticationContext] = context;
        CFTypeRef result = NULL;
        OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef)request, &result);
        [context invalidate];
        NSData *data = CFBridgingRelease(result);
        if (status == errSecSuccess) {
            if (![data isKindOfClass:NSData.class] || data.length != 32) return errSecDecode;
            [data getBytes:output length:32];
        }
        if (status != errSecSuccess && operation == 1) removeKey();
        return status;
    }
}
