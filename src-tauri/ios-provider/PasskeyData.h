#import <Foundation/Foundation.h>

// Fixed-size WebAuthn ES256 encoding for device-bound credentials.
BOOL KTValidRP(NSString *rp);
BOOL KTValidHandle(NSData *handle);
BOOL KTValidName(NSString *name);
BOOL KTAllowedCredential(NSArray<NSData *> *allowed, NSData *credentialID);
NSData *KTApplicationTag(NSString *rp, NSData *credentialID);
NSData *KTAssertionData(NSString *rp);
NSData *KTSignedMessage(NSString *rp, NSData *clientDataHash);
NSData *KTNoneAttestation(NSString *rp, NSData *credentialID, NSData *publicPoint);
