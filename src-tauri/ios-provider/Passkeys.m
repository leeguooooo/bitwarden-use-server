// Built only by the opt-in iOS credential-provider target. The only request
// entry points are AuthenticationServices callbacks. There is no JS bridge.
#import "Provider.h"
#import "PasskeyData.h"
#import <LocalAuthentication/LocalAuthentication.h>
#import <Security/Security.h>

static NSString *copyForLanguage(NSString *en, NSString *zh, NSString *ja) {
    NSString *lang=NSLocale.preferredLanguages.firstObject;
    return [lang hasPrefix:@"zh"] ? zh : ([lang hasPrefix:@"ja"] ? ja : en);
}

static NSDictionary *metadataQuery(NSString *rp) {
    return @{(__bridge id)kSecClass:(__bridge id)kSecClassGenericPassword,
        (__bridge id)kSecAttrService:[@"com.leeguooooo.bwupreview.passkey.v1." stringByAppendingString:rp],
        (__bridge id)kSecAttrSynchronizable:@NO};
}

// Public credential metadata only. Never store an export, wrapped copy,
// server token or fallback software private key.
static NSArray<NSDictionary *> *records(NSString *rp) {
    if (!KTValidRP(rp)) return nil;
    NSMutableDictionary *query=[metadataQuery(rp) mutableCopy];
    query[(__bridge id)kSecMatchLimit]=(__bridge id)kSecMatchLimitAll;
    query[(__bridge id)kSecReturnData]=@YES;
    CFTypeRef value=NULL;
    OSStatus status=SecItemCopyMatching((__bridge CFDictionaryRef)query,&value);
    if (status==errSecItemNotFound) return @[];
    if (status!=errSecSuccess) return nil;
    NSArray *raw=CFBridgingRelease(value);
    if (![raw isKindOfClass:NSArray.class]) return nil;
    NSMutableArray *results=[NSMutableArray array];
    for (NSData *data in raw) {
        if (![data isKindOfClass:NSData.class] || data.length>4096) return nil;
        NSDictionary *row=[NSPropertyListSerialization propertyListWithData:data options:0 format:NULL error:NULL];
        if (![row isKindOfClass:NSDictionary.class] || ![rp isEqual:row[@"rp"]] ||
            !KTValidHandle(row[@"user"]) || !KTValidName(row[@"name"]) || !KTApplicationTag(rp,row[@"id"])) return nil;
        [results addObject:row];
    }
    return results;
}

static NSDictionary *keyQuery(NSString *rp, NSData *identifier) {
    return @{(__bridge id)kSecClass:(__bridge id)kSecClassKey,
        (__bridge id)kSecAttrKeyType:(__bridge id)kSecAttrKeyTypeECSECPrimeRandom,
        (__bridge id)kSecAttrKeyClass:(__bridge id)kSecAttrKeyClassPrivate,
        (__bridge id)kSecAttrTokenID:(__bridge id)kSecAttrTokenIDSecureEnclave,
        (__bridge id)kSecAttrApplicationTag:KTApplicationTag(rp,identifier)};
}

static void discardUnissued(NSDictionary *row,BOOL metadataSaved) {
    if (!row) return;
    if (metadataSaved) {
        NSMutableDictionary *item=[metadataQuery(row[@"rp"]) mutableCopy];
        item[(__bridge id)kSecAttrAccount]=[row[@"id"] base64EncodedStringWithOptions:0];
        SecItemDelete((__bridge CFDictionaryRef)item);
    }
    SecItemDelete((__bridge CFDictionaryRef)keyQuery(row[@"rp"],row[@"id"]));
}

static NSData *newAttestation(NSDictionary *row) {
    NSString *rp=row[@"rp"];
    NSData *identifier=row[@"id"];
    SecAccessControlRef acl=SecAccessControlCreateWithFlags(NULL,
        kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly,
        kSecAccessControlPrivateKeyUsage | kSecAccessControlUserPresence,NULL);
    if (!acl) return nil;
    NSDictionary *keyAttributes=@{
        (__bridge id)kSecAttrKeyType:(__bridge id)kSecAttrKeyTypeECSECPrimeRandom,
        (__bridge id)kSecAttrKeySizeInBits:@256,
        (__bridge id)kSecAttrTokenID:(__bridge id)kSecAttrTokenIDSecureEnclave,
        (__bridge id)kSecPrivateKeyAttrs:@{
            (__bridge id)kSecAttrIsPermanent:@YES,
            (__bridge id)kSecAttrApplicationTag:KTApplicationTag(rp,identifier),
            (__bridge id)kSecAttrAccessControl:CFBridgingRelease(acl)}};
    SecKeyRef privateKey=SecKeyCreateRandomKey((__bridge CFDictionaryRef)keyAttributes,NULL);
    if (!privateKey) return nil;
    SecKeyRef publicKey=SecKeyCopyPublicKey(privateKey);
    CFRelease(privateKey);
    NSData *point=nil;
    if (publicKey) {
        point=CFBridgingRelease(SecKeyCopyExternalRepresentation(publicKey,NULL));
        CFRelease(publicKey);
    }
    NSData *attestation=KTNoneAttestation(rp,identifier,point);
    NSMutableDictionary *item=[metadataQuery(rp) mutableCopy];
    NSData *encoded=[NSPropertyListSerialization dataWithPropertyList:row format:NSPropertyListBinaryFormat_v1_0
        options:0 error:NULL];
    item[(__bridge id)kSecAttrAccessible]=(__bridge id)kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly;
    item[(__bridge id)kSecAttrAccount]=[identifier base64EncodedStringWithOptions:0];
    if (encoded) item[(__bridge id)kSecValueData]=encoded;
    if (!attestation || !encoded || SecItemAdd((__bridge CFDictionaryRef)item,NULL)!=errSecSuccess) {
        discardUnissued(row,NO);
        return nil;
    }
    return attestation;
}

static NSData *assertion(NSDictionary *row,NSData *hash,LAContext *context) {
    NSData *message=KTSignedMessage(row[@"rp"],hash);
    if (!message || !context) return nil;
    NSMutableDictionary *query=[keyQuery(row[@"rp"],row[@"id"]) mutableCopy];
    query[(__bridge id)kSecReturnRef]=@YES;
    query[(__bridge id)kSecUseAuthenticationContext]=context;
    CFTypeRef result=NULL;
    if (SecItemCopyMatching((__bridge CFDictionaryRef)query,&result)!=errSecSuccess || !result) return nil;
    SecKeyRef key=(SecKeyRef)result;
    NSDictionary *attrs=CFBridgingRelease(SecKeyCopyAttributes(key));
    NSData *signature=nil;
    if ([attrs[(__bridge id)kSecAttrTokenID] isEqual:(__bridge id)kSecAttrTokenIDSecureEnclave]) {
        signature=CFBridgingRelease(SecKeyCreateSignature(key,kSecKeyAlgorithmECDSASignatureMessageX962SHA256,
            (__bridge CFDataRef)message,NULL));
    }
    CFRelease(key);
    return signature;
}

@interface KTPasskeyProvider : KTCredentialProvider
@end

@implementation KTPasskeyProvider {
    LAContext *_verification;
    NSString *_rp;
    NSData *_hash;
    NSDictionary *_registration;
    NSArray<NSData *> *_excluded;
    NSArray<NSDictionary *> *_choices;
}

- (void)wipe {
    [_verification invalidate];
    _verification=nil;
    _rp=nil;
    _hash=nil;
    _registration=nil;
    _excluded=nil;
    _choices=nil;
    [super wipe];
}

- (void)fail:(ASExtensionErrorCode)code {
    [self wipe];
    [self.extensionContext cancelRequestWithError:[NSError errorWithDomain:ASExtensionErrorDomain code:code userInfo:nil]];
}

// This callback is never allowed to authorize a signature.
- (void)provideCredentialWithoutUserInteractionForRequest:(id<ASCredentialRequest>)request API_AVAILABLE(ios(17.0)) {
    [self fail:ASExtensionErrorCodeUserInteractionRequired];
}

- (BOOL)beginForRP:(NSString *)rp hash:(NSData *)hash {
    if (!KTValidRP(rp) || ![hash isKindOfClass:NSData.class] || hash.length!=32) {
        [self fail:ASExtensionErrorCodeFailed];
        return NO;
    }
    [self start];
    _rp=[rp copy];
    _hash=[hash copy];
    [self label:copyForLanguage(@"Relying party",@"请求网站",@"認証先")];
    [self label:_rp].lineBreakMode=NSLineBreakByCharWrapping;
    return YES;
}

- (void)prepareInterfaceForPasskeyRegistration:(id<ASCredentialRequest>)registrationRequest API_AVAILABLE(ios(17.0)) {
    if (@available(iOS 18.0,*)) {
        if (![registrationRequest isKindOfClass:ASPasskeyCredentialRequest.class] ||
            registrationRequest.type!=ASCredentialRequestTypePasskeyRegistration ||
            ![registrationRequest.credentialIdentity isKindOfClass:ASPasskeyCredentialIdentity.class]) {
            [self fail:ASExtensionErrorCodeFailed];
            return;
        }
        ASPasskeyCredentialRequest *request=(ASPasskeyCredentialRequest *)registrationRequest;
        ASPasskeyCredentialIdentity *identity=(ASPasskeyCredentialIdentity *)request.credentialIdentity;
        if (![request.supportedAlgorithms containsObject:@(-7)] || !KTValidHandle(identity.userHandle) ||
            !KTValidName(identity.userName) || request.registrationExtensionInput.largeBlob) {
            [self fail:ASExtensionErrorCodeFailed];
            return;
        }
        if (![self beginForRP:identity.relyingPartyIdentifier hash:request.clientDataHash]) return;
        NSMutableArray *excluded=[NSMutableArray array];
        for (ASAuthorizationPlatformPublicKeyCredentialDescriptor *descriptor in request.excludedCredentials) {
            if (!descriptor.credentialID.length) { [self fail:ASExtensionErrorCodeFailed]; return; }
            [excluded addObject:[descriptor.credentialID copy]];
        }
        _excluded=[excluded copy];
        _registration=@{@"rp":_rp,@"user":[identity.userHandle copy],@"name":[identity.userName copy]};
        [self label:identity.userName];
        [self label:copyForLanguage(
            @"Device only. This passkey cannot be exported, restored or synced. Keep another sign-in method. iOS may suggest this account on the sign-in sheet.",
            @"仅此设备可用，无法导出、恢复或同步。请保留其他登录方式。iOS 可在登录面板中建议此账号。",
            @"この端末専用です。書き出し・復元・同期はできません。別のログイン手段を保持してください。iOS はこのアカウントを候補として表示できます。")];
        [self button:copyForLanguage(@"Verify and create passkey",@"验证并创建通行密钥",@"認証してパスキーを作成")
              action:@selector(verify:)];
        return;
    }
    [self fail:ASExtensionErrorCodeFailed];
}

- (void)prepareInterfaceToProvideCredentialForRequest:(id<ASCredentialRequest>)request API_AVAILABLE(ios(17.0)) {
    if (@available(iOS 18.0,*)) {
        if ([request isKindOfClass:ASPasskeyCredentialRequest.class] &&
            request.type==ASCredentialRequestTypePasskeyAssertion &&
            [request.credentialIdentity isKindOfClass:ASPasskeyCredentialIdentity.class]) {
            ASPasskeyCredentialRequest *passkey=(ASPasskeyCredentialRequest *)request;
            ASPasskeyCredentialIdentity *identity=(ASPasskeyCredentialIdentity *)request.credentialIdentity;
            if (!KTValidHandle(identity.userHandle) || identity.credentialID.length!=32 ||
                passkey.assertionExtensionInput.largeBlob) { [self fail:ASExtensionErrorCodeFailed]; return; }
            [self chooseForRP:identity.relyingPartyIdentifier hash:passkey.clientDataHash
                     allowed:@[identity.credentialID] handle:identity.userHandle];
            return;
        }
    }
    [self fail:ASExtensionErrorCodeCredentialIdentityNotFound];
}

- (void)prepareCredentialListForServiceIdentifiers:(NSArray<ASCredentialServiceIdentifier *> *)identifiers
                              requestParameters:(ASPasskeyCredentialRequestParameters *)parameters API_AVAILABLE(ios(17.0)) {
    if (!parameters) { [super prepareCredentialListForServiceIdentifiers:identifiers]; return; }
    if (@available(iOS 18.0,*)) {
        if (parameters.extensionInput.largeBlob) { [self fail:ASExtensionErrorCodeFailed]; return; }
        [self chooseForRP:parameters.relyingPartyIdentifier hash:parameters.clientDataHash
                 allowed:parameters.allowedCredentials handle:nil];
        return;
    }
    [self fail:ASExtensionErrorCodeFailed];
}

- (void)chooseForRP:(NSString *)rp hash:(NSData *)hash allowed:(NSArray<NSData *> *)allowed handle:(NSData *)handle {
    if (![self beginForRP:rp hash:hash]) return;
    NSMutableArray *choices=[NSMutableArray array];
    [self label:copyForLanguage(@"Verify to sign in with a device passkey",@"验证后使用本机通行密钥登录",@"認証して端末のパスキーでログイン")];
    for (NSDictionary *row in records(rp)) {
        if (!KTAllowedCredential(allowed,row[@"id"]) || (handle && ![handle isEqual:row[@"user"]])) continue;
        [self button:row[@"name"] action:@selector(verify:)].tag=choices.count;
        [choices addObject:row];
    }
    _choices=[choices copy];
    if (!_choices.count) [self fail:ASExtensionErrorCodeCredentialIdentityNotFound];
}

- (void)verify:(UIButton *)sender {
    if (![self requestLive] || !_rp || !_hash || _verification || ![sender isDescendantOfView:self.view] || !sender.window) return;
    if (!_registration && (sender.tag<0 || (NSUInteger)sender.tag>=_choices.count)) return;
    sender.enabled=NO;
    LAContext *context=[LAContext new];
    _verification=context;
    context.touchIDAuthenticationAllowableReuseDuration=0;
    NSString *reason=[NSString stringWithFormat:@"%@ · %@", _rp,
       copyForLanguage(@"Verify the device owner to use a passkey",@"验证设备持有人以使用通行密钥",@"パスキーを使用するために本人確認します")];
    NSDictionary *row=_registration ?: _choices[sender.tag];
    BOOL creating=(_registration!=nil);
    __weak KTPasskeyProvider *provider=self;
    [context evaluatePolicy:LAPolicyDeviceOwnerAuthentication localizedReason:reason reply:^(BOOL ok,NSError *error) {
        dispatch_async(dispatch_get_main_queue(), ^{
            KTPasskeyProvider *controller=provider;
            if (!controller || controller->_verification!=context || ![controller requestLive]) return;
            if (!ok) { [controller cancel]; return; }
            if (@available(iOS 18.0,*)) {
                if (creating) [controller registerVerified:row context:context];
                else [controller assertVerified:row context:context];
            } else [controller fail:ASExtensionErrorCodeFailed];
        });
    }];
}

- (void)registerVerified:(NSDictionary *)pending context:(LAContext *)context API_AVAILABLE(ios(18.0)) {
    NSArray *existing=records(_rp);
    if (!existing) { [self fail:ASExtensionErrorCodeFailed]; return; }
    for (NSDictionary *record in existing) {
        if ([_excluded containsObject:record[@"id"]]) {
            [self fail:ASExtensionErrorCodeMatchedExcludedCredential];
            return;
        }
    }
    NSMutableData *identifier=[NSMutableData dataWithLength:32];
    if (SecRandomCopyBytes(kSecRandomDefault,identifier.length,identifier.mutableBytes)!=errSecSuccess) {
        [self fail:ASExtensionErrorCodeFailed];
        return;
    }
    NSMutableDictionary *created=[pending mutableCopy];
    created[@"id"]=[identifier copy];
    NSDictionary *row=[created copy];
    NSData *hash=_hash;
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED,0), ^{
        NSData *attestation=newAttestation(row);
        dispatch_async(dispatch_get_main_queue(), ^{
            if (self->_verification!=context || ![self requestLive]) {
                if (attestation) discardUnissued(row,YES);
                return;
            }
            if (!attestation) { [self fail:ASExtensionErrorCodeFailed]; return; }
            ASPasskeyCredentialIdentity *index=[[ASPasskeyCredentialIdentity alloc]
                initWithRelyingPartyIdentifier:row[@"rp"] userName:row[@"name"]
                credentialID:row[@"id"] userHandle:row[@"user"] recordIdentifier:nil];
            [ASCredentialIdentityStore.sharedStore saveCredentialIdentityEntries:@[index] completion:nil];
            ASPasskeyRegistrationCredential *response=[[ASPasskeyRegistrationCredential alloc]
                initWithRelyingParty:row[@"rp"] clientDataHash:hash credentialID:row[@"id"]
                attestationObject:attestation];
            [self wipe];
            // Completion expiry describes the OS background execution grant,
            // not the relying party's registration result. Never delete an issued key.
            [self.extensionContext completeRegistrationRequestWithSelectedPasskeyCredential:response completionHandler:nil];
        });
    });
}

- (void)assertVerified:(NSDictionary *)row context:(LAContext *)context API_AVAILABLE(ios(18.0)) {
    NSData *hash=_hash;
    if (![_rp isEqual:row[@"rp"]] || ![_choices containsObject:row]) {
        [self fail:ASExtensionErrorCodeCredentialIdentityNotFound];
        return;
    }
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED,0), ^{
        NSData *signature=assertion(row,hash,context);
        dispatch_async(dispatch_get_main_queue(), ^{
            if (self->_verification!=context || ![self requestLive]) return;
            if (!signature.length) { [self fail:ASExtensionErrorCodeFailed]; return; }
            ASPasskeyAssertionCredential *response=[[ASPasskeyAssertionCredential alloc]
                initWithUserHandle:row[@"user"] relyingParty:row[@"rp"] signature:signature
                clientDataHash:hash authenticatorData:KTAssertionData(row[@"rp"]) credentialID:row[@"id"]];
            [self wipe];
            [self.extensionContext completeAssertionRequestWithSelectedPasskeyCredential:response completionHandler:nil];
        });
    });
}
@end
