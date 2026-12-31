#import <Foundation/Foundation.h>

// A destination is the exact ASCII HTTPS origin reported by iOS.
// The vault host is configured independently by the user in Settings.
NSString *KTOrigin(NSString *value, BOOL rootOnly);

@interface KTCandidate : NSObject
@property(nonatomic, copy, readonly) NSString *username;
- (NSString *)approvedPassword;
- (NSString *)approvedCodeAt:(NSTimeInterval)now expires:(NSTimeInterval *)expires;
- (void)invalidate;
@end

@interface KTVault : NSObject
- (void)loadFrom:(NSString *)server
     destination:(NSString *)destination
           email:(NSString *)email
        password:(NSString *)password
            code:(NSString *)code
         oneTime:(BOOL)oneTime
      completion:(void (^)(NSArray<KTCandidate *> *))completion;
- (void)cancel;
@end
