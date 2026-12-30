#import "PasskeyData.h"
#import <CommonCrypto/CommonDigest.h>

static NSData *digest(NSData *bytes) {
    uint8_t hash[CC_SHA256_DIGEST_LENGTH];
    CC_SHA256(bytes.bytes, (CC_LONG)bytes.length, hash);
    return [NSData dataWithBytes:hash length:sizeof(hash)];
}

// Use exactly the RP ID from AuthenticationServices. Never infer an RP ID
// from a password service URL, a display label, or a parent domain.
BOOL KTValidRP(NSString *rp) {
    if (![rp isKindOfClass:NSString.class] || rp.length > 253 ||
        ![rp canBeConvertedToEncoding:NSASCIIStringEncoding]) return NO;
    NSArray<NSString *> *parts = [rp componentsSeparatedByString:@"."];
    if (parts.count < 2 || parts.lastObject.length < 2) return NO;
    NSString *letters = @"abcdefghijklmnopqrstuvwxyz";
    NSCharacterSet *invalid = [[NSCharacterSet characterSetWithCharactersInString:
        [letters stringByAppendingString:@"0123456789-"]] invertedSet];
    for (NSString *label in parts) {
        if (label.length == 0 || label.length > 63 || [label hasPrefix:@"-"] ||
            [label hasSuffix:@"-"] || [label hasPrefix:@"xn--"] ||
            [label rangeOfCharacterFromSet:invalid].location != NSNotFound) return NO;
    }
    NSCharacterSet *notLetter = [[NSCharacterSet characterSetWithCharactersInString:letters] invertedSet];
    return [parts.lastObject rangeOfCharacterFromSet:notLetter].location == NSNotFound;
}

BOOL KTValidHandle(NSData *handle) {
    return [handle isKindOfClass:NSData.class] && handle.length > 0 && handle.length <= 64;
}

BOOL KTValidName(NSString *name) {
    return [name isKindOfClass:NSString.class] && name.length > 0 && name.length <= 128 &&
        [name rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location == NSNotFound &&
        [name rangeOfCharacterFromSet:NSCharacterSet.newlineCharacterSet].location == NSNotFound;
}

BOOL KTAllowedCredential(NSArray<NSData *> *allowed, NSData *credentialID) {
    if (![credentialID isKindOfClass:NSData.class] || credentialID.length != 32 ||
        ![allowed isKindOfClass:NSArray.class]) return NO;
    return !allowed.count || [allowed containsObject:credentialID];
}

NSData *KTApplicationTag(NSString *rp, NSData *credentialID) {
    if (!KTValidRP(rp) || ![credentialID isKindOfClass:NSData.class] || credentialID.length != 32) return nil;
    NSMutableData *tag = [[@"KeyTomo.Passkey.v1." dataUsingEncoding:NSASCIIStringEncoding] mutableCopy];
    [tag appendData:digest([rp dataUsingEncoding:NSASCIIStringEncoding])];
    [tag appendData:credentialID];
    return tag;
}

// After user approval and successful OS verification, set UP and UV. No backup
// eligibility, sync, extensions or signature counter. AT only for registration.
static NSMutableData *authData(NSString *rp, BOOL registration) {
    if (!KTValidRP(rp)) return nil;
    NSMutableData *data = [digest([rp dataUsingEncoding:NSASCIIStringEncoding]) mutableCopy];
    uint8_t flagsAndCounter[] = {registration ? 0x45 : 0x05, 0, 0, 0, 0};
    [data appendBytes:flagsAndCounter length:sizeof(flagsAndCounter)];
    return data;
}

NSData *KTAssertionData(NSString *rp) { return authData(rp, NO); }

NSData *KTSignedMessage(NSString *rp, NSData *clientDataHash) {
    if (![clientDataHash isKindOfClass:NSData.class] || clientDataHash.length != 32) return nil;
    NSMutableData *data = authData(rp, NO);
    [data appendData:clientDataHash];
    return data;
}

NSData *KTNoneAttestation(NSString *rp, NSData *credentialID, NSData *publicPoint) {
    if (!KTValidRP(rp) || ![credentialID isKindOfClass:NSData.class] || credentialID.length != 32 ||
        ![publicPoint isKindOfClass:NSData.class] || publicPoint.length != 65) return nil;
    const uint8_t *point = publicPoint.bytes;
    if (point[0] != 4) return nil;
    NSMutableData *data = authData(rp, YES);
    uint8_t fields[18] = {0}; // AAGUID = zero, then 2-byte credential ID length
    fields[17] = 32;
    [data appendBytes:fields length:sizeof(fields)];
    [data appendData:credentialID];

    // CBOR COSE_Key {1: 2, 3: -7, -1: 1, -2: x, -3: y}.
    const uint8_t xHeader[] = {0xa5,1,2,3,0x26,0x20,1,0x21,0x58,0x20};
    const uint8_t yHeader[] = {0x22,0x58,0x20};
    [data appendBytes:xHeader length:sizeof(xHeader)];
    [data appendBytes:point+1 length:32];
    [data appendBytes:yHeader length:sizeof(yHeader)];
    [data appendBytes:point+33 length:32];
    if (data.length != 164) return nil;
    // CBOR {"fmt": "none", "attStmt": {}, "authData": bytes(164)}.
    static const char header[] = "\xa3\x63" "fmt" "\x64" "none" "\x67" "attStmt" "\xa0\x68" "authData" "\x58\xa4";
    NSMutableData *result = [NSMutableData dataWithBytes:header length:sizeof(header)-1];
    [result appendData:data];
    return result;
}
