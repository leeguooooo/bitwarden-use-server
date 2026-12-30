#import <AuthenticationServices/AuthenticationServices.h>
#import <UIKit/UIKit.h>

@interface KTCredentialProvider : ASCredentialProviderViewController
- (void)start;
- (void)wipe;
- (void)cancel;
- (UILabel *)label:(NSString *)text;
- (UIButton *)button:(NSString *)title action:(SEL)action;
@end
