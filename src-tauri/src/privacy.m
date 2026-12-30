// The application owns only one WKWebView. Never put vault data in the overlay.
#import <TargetConditionals.h>
#import <WebKit/WebKit.h>
#import <QuartzCore/QuartzCore.h>
#import <objc/runtime.h>
#if TARGET_OS_IOS
#import <UIKit/UIKit.h>
typedef UIView KTView;
static NSString *const lockScript =
    @"window.dispatchEvent(new Event('keytomo:suspend'));"
     "if (!document.getElementById('vault')?.hidden) document.getElementById('lock')?.click();"
     "!document.getElementById('vault') || document.getElementById('vault').hidden";
#else
#import <AppKit/AppKit.h>
typedef NSView KTView;
#endif

@interface KTPrivacy : NSObject
@property(nonatomic, weak) WKWebView *web;
@property(nonatomic, strong) KTView *cover;
@property(nonatomic) NSUInteger epoch;
@property(nonatomic) BOOL backgrounded;
@property(nonatomic) BOOL retry;
@end

@implementation KTPrivacy
- (void)shield:(NSNotification *)note {
    self.epoch++;
    WKWebView *web = self.web;
    if (!web || self.cover) return;
    KTView *cover = [[KTView alloc] initWithFrame:web.bounds];
#if TARGET_OS_IOS
    cover.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
    cover.backgroundColor = [UIColor colorWithRed:0.11 green:0.11 blue:0.19 alpha:1];
    [web addSubview:cover];
    [web bringSubviewToFront:cover];
#else
    cover.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    cover.wantsLayer = YES;
    cover.layer.backgroundColor = [NSColor colorWithSRGBRed:0.11 green:0.11 blue:0.19 alpha:1].CGColor;
    [web addSubview:cover positioned:NSWindowAbove relativeTo:nil];
#endif
    self.cover = cover;
}

#if TARGET_OS_IOS
- (void)enterBackground:(NSNotification *)note {
    [self shield:note];
    self.backgrounded = YES;
    self.retry = NO;
    [self.web evaluateJavaScript:lockScript completionHandler:nil];
}
#endif

- (void)activate:(NSNotification *)note {
    NSUInteger epoch = self.epoch;
#if TARGET_OS_IOS
    if (self.backgrounded) {
        // WebKit may freeze before JavaScript executes. Recheck before revealing.
        [self.web evaluateJavaScript:lockScript
            completionHandler:^(id result, NSError *error) {
                if (self.epoch != epoch) return;
                if (error || ![result isEqual:@YES]) {
                    if (!self.retry) {
                        self.retry = YES;
                        [self.web reload];
                        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, NSEC_PER_SEC), dispatch_get_main_queue(), ^{
                            if (self.epoch == epoch) [self activate:nil];
                        });
                    }
                    return;
                }
                self.backgrounded = NO;
                [self.cover removeFromSuperview];
                self.cover = nil;
            }];
        return;
    }
#else
    // Touch ID can deactivate the app. Never re-lock mid-prompt.
    (void)epoch;
#endif
    [self.cover removeFromSuperview];
    self.cover = nil;
}
@end

void keytomo_install_privacy(void *raw) {
    WKWebView *web = (__bridge WKWebView *)raw;
    KTPrivacy *guard = [KTPrivacy new];
    guard.web = web;
    static char key;
    objc_setAssociatedObject(web, &key, guard, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    NSNotificationCenter *notifications = [NSNotificationCenter defaultCenter];
#if TARGET_OS_IOS
    [notifications addObserver:guard selector:@selector(shield:) name:UIApplicationWillResignActiveNotification object:nil];
    [notifications addObserver:guard selector:@selector(enterBackground:) name:UIApplicationDidEnterBackgroundNotification object:nil];
    [notifications addObserver:guard selector:@selector(activate:) name:UIApplicationDidBecomeActiveNotification object:nil];
#else
    [notifications addObserver:guard selector:@selector(shield:) name:NSApplicationWillResignActiveNotification object:nil];
    [notifications addObserver:guard selector:@selector(activate:) name:NSApplicationDidBecomeActiveNotification object:nil];
#endif
}
