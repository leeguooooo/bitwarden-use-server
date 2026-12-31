#import "Provider.h"
#import <Security/Security.h>
#import "Vault.h"
#import "RequestWindow.h"

// Configuration exists only in this extension's private, device-only keychain.
// There is no shared group, URL handoff or configuration from a requesting app.
static NSMutableDictionary *serverQuery(void) {
    return [@{(__bridge id)kSecClass:(__bridge id)kSecClassGenericPassword,
              (__bridge id)kSecAttrService:@"com.leeguooooo.bwupreview.autofill.server",
              (__bridge id)kSecAttrAccount:@"root",
              (__bridge id)kSecAttrSynchronizable:@NO} mutableCopy];
}
static BOOL saveRoot(NSString *root) {
    if (!root || ![root isEqual:KTOrigin(root,YES)]) return NO;
    NSMutableDictionary *query=serverQuery();
    NSDictionary *values=@{(__bridge id)kSecValueData:[root dataUsingEncoding:NSUTF8StringEncoding],
                           (__bridge id)kSecAttrAccessible:(__bridge id)kSecAttrAccessibleWhenUnlockedThisDeviceOnly};
    OSStatus result=SecItemUpdate((__bridge CFDictionaryRef)query,(__bridge CFDictionaryRef)values);
    if (result!=errSecItemNotFound) return result==errSecSuccess;
    [query addEntriesFromDictionary:values];
    return SecItemAdd((__bridge CFDictionaryRef)query,NULL)==errSecSuccess;
}
static NSString *readRoot(void) {
    NSMutableDictionary *query=serverQuery();
    query[(__bridge id)kSecReturnData]=@YES;
    CFTypeRef value=NULL;
    if (SecItemCopyMatching((__bridge CFDictionaryRef)query,&value)!=errSecSuccess) return nil;
    NSData *data=CFBridgingRelease(value);
    return KTOrigin([[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding],YES);
}
static NSString *tr(NSString *en, NSString *zh, NSString *ja) {
    NSString *lang=NSLocale.preferredLanguages.firstObject;
    return [lang hasPrefix:@"zh"]?zh:([lang hasPrefix:@"ja"]?ja:en);
}

@implementation KTCredentialProvider {
    UIStackView *_stack;
    UILabel *_status;
    UITextField *_root, *_email, *_password, *_otp;
    NSString *_server, *_destination;
    KTVault *_vault;
    NSArray<KTCandidate *> *_matches;
    NSTimer *_timer;
    NSTimeInterval _started, _wall;
    BOOL _active, _configuring, _oneTime;
}
- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor=UIColor.systemBackgroundColor;
    UIScrollView *scroll=[UIScrollView new];
    scroll.translatesAutoresizingMaskIntoConstraints=NO;
    [self.view addSubview:scroll];
    _stack=[UIStackView new];
    _stack.axis=UILayoutConstraintAxisVertical;
    _stack.spacing=14;
    _stack.translatesAutoresizingMaskIntoConstraints=NO;
    [scroll addSubview:_stack];
    UILayoutGuide *bounds=self.view.safeAreaLayoutGuide, *content=scroll.contentLayoutGuide;
    [NSLayoutConstraint activateConstraints:@[
        [scroll.topAnchor constraintEqualToAnchor:bounds.topAnchor],
        [scroll.leadingAnchor constraintEqualToAnchor:bounds.leadingAnchor],
        [scroll.trailingAnchor constraintEqualToAnchor:bounds.trailingAnchor],
        [scroll.bottomAnchor constraintLessThanOrEqualToAnchor:bounds.bottomAnchor],
        [scroll.bottomAnchor constraintEqualToAnchor:self.view.keyboardLayoutGuide.topAnchor],
        [_stack.widthAnchor constraintEqualToAnchor:scroll.frameLayoutGuide.widthAnchor constant:-40],
        [_stack.leadingAnchor constraintEqualToAnchor:content.leadingAnchor constant:20],
        [_stack.trailingAnchor constraintEqualToAnchor:content.trailingAnchor constant:-20],
        [_stack.topAnchor constraintEqualToAnchor:content.topAnchor constant:20],
        [_stack.bottomAnchor constraintEqualToAnchor:content.bottomAnchor constant:-20]
    ]];
    [NSNotificationCenter.defaultCenter addObserver:self selector:@selector(background:)
        name:NSExtensionHostWillResignActiveNotification object:nil];
}
- (void)dealloc {
    [_timer invalidate];
    [_vault cancel];
    [NSNotificationCenter.defaultCenter removeObserver:self];
}
- (void)background:(NSNotification *)notification { [self cancel]; }

- (void)wipe {
    _active=NO; _oneTime=NO;
    [_timer invalidate]; _timer=nil;
    [_vault cancel]; _vault=nil;
    _password.text=_otp.text=_email.text=@"";
    for (KTCandidate *item in _matches) [item invalidate];
    _matches=nil;
    _destination=_server=nil;
    for (UIView *view in _stack.arrangedSubviews) [view removeFromSuperview];
    _password=_otp=_email=_root=nil;
    _status=nil;
}
- (void)cancel {
    if (!_active) return;
    [self dismissViewControllerAnimated:NO completion:nil];
    [self wipe];
    [self.extensionContext cancelRequestWithError:[NSError errorWithDomain:ASExtensionErrorDomain
         code:ASExtensionErrorCodeUserCanceled userInfo:nil]];
}
- (BOOL)requestLive {
    if (!_active) return NO;
    if (KTWithinRequest(_started,_wall,NSProcessInfo.processInfo.systemUptime,NSDate.date.timeIntervalSince1970))
        return YES;
    [self cancel];
    return NO;
}
- (void)start {
    [self loadViewIfNeeded];
    [self wipe];
    _started=NSProcessInfo.processInfo.systemUptime;
    _wall=NSDate.date.timeIntervalSince1970;
    _active=YES;
    __weak KTCredentialProvider *provider=self;
    _timer=[NSTimer scheduledTimerWithTimeInterval:90 repeats:NO block:^(NSTimer *timer){
        KTCredentialProvider *current=provider;
        if (current && current->_timer==timer) [current cancel];
    }];
    [self button:tr(@"Cancel",@"取消",@"キャンセル") action:@selector(cancel)];
    UILabel *title=[self label:@"KeyTomo AutoFill"];
    title.font=[UIFont preferredFontForTextStyle:UIFontTextStyleTitle2];
    _status=[self label:@""];
    _status.textColor=UIColor.systemRedColor;
}
- (UILabel *)label:(NSString *)text {
    UILabel *label=[UILabel new];
    label.text=text;
    label.numberOfLines=0;
    label.adjustsFontForContentSizeCategory=YES;
    [_stack addArrangedSubview:label];
    return label;
}
- (UIButton *)button:(NSString *)title action:(SEL)action {
    UIButton *button=[UIButton buttonWithType:UIButtonTypeSystem];
    button.titleLabel.numberOfLines=0;
    button.titleLabel.lineBreakMode=NSLineBreakByCharWrapping;
    [button setTitle:title forState:UIControlStateNormal];
    [button.heightAnchor constraintGreaterThanOrEqualToConstant:44].active=YES;
    [button addTarget:self action:action forControlEvents:UIControlEventTouchUpInside];
    [_stack addArrangedSubview:button];
    return button;
}
- (UITextField *)field:(NSString *)title secure:(BOOL)secure {
    UITextField *field=[UITextField new];
    field.accessibilityLabel=field.placeholder=title;
    field.borderStyle=UITextBorderStyleRoundedRect;
    field.secureTextEntry=secure;
    field.textContentType=@"";
    field.autocorrectionType=UITextAutocorrectionTypeNo;
    field.spellCheckingType=UITextSpellCheckingTypeNo;
    field.autocapitalizationType=UITextAutocapitalizationTypeNone;
    [field.heightAnchor constraintGreaterThanOrEqualToConstant:44].active=YES;
    [_stack addArrangedSubview:field];
    return field;
}
- (void)prepareInterfaceForExtensionConfiguration {
    [self start];
    _configuring=YES;
    [self label:tr(@"Enter your own trusted KeyTomo HTTPS server. Verify its address before continuing.",
        @"请填写自己的可信 KeyTomo HTTPS 服务，确认地址后再继续。",
        @"自分の信頼できる KeyTomo HTTPS サーバーを入力し、アドレスを確認してください。")];
    _root=[self field:@"https://vault.example.org" secure:NO];
    _root.keyboardType=UIKeyboardTypeURL;
    _root.text=readRoot();
    [self button:tr(@"Review server",@"核对服务器",@"サーバーを確認") action:@selector(checkRoot)];
}
- (void)checkRoot {
    if (![self requestLive] || !_configuring || !_root.enabled) return;
    NSString *root=KTOrigin(_root.text,YES);
    if (!root) { _status.text=tr(@"Use an HTTPS hostname only.",@"仅支持 HTTPS 域名。",@"HTTPS のホスト名のみ指定できます。"); return; }
    _root.enabled=NO;
    _status.text=@"";
    _server=root;
    [self label:root].lineBreakMode=NSLineBreakByCharWrapping;
    [self button:tr(@"Trust this server",@"信任此服务器",@"このサーバーを信頼する") action:@selector(trust)];
}
- (void)trust {
    if (![self requestLive] || !_configuring || !_server) return;
    if (!saveRoot(_server)) { _status.text=tr(@"Cannot save server.",@"无法保存服务器。",@"保存できません。"); return;}
    [self wipe];
    [self.extensionContext completeExtensionConfigurationRequest];
}
- (void)prepareCredentialListForServiceIdentifiers:(NSArray<ASCredentialServiceIdentifier *> *)identifiers {
    [self prepareSite:identifiers oneTime:NO];
}
- (void)prepareOneTimeCodeCredentialListForServiceIdentifiers:(NSArray<ASCredentialServiceIdentifier *> *)identifiers API_AVAILABLE(ios(18.0)) {
    [self prepareSite:identifiers oneTime:YES];
}
- (void)prepareSite:(NSArray<ASCredentialServiceIdentifier *> *)identifiers oneTime:(BOOL)oneTime {
    [self start];
    _configuring=NO; _oneTime=oneTime;
    _server=readRoot();
    if (!_server) {
        _status.text=tr(@"Enable KeyTomo in Settings and configure the server first.",
                        @"请先从系统设置启用 KeyTomo 并配置服务器。",@"設定で KeyTomo とサーバーを設定してください。");
        return;
    }
    ASCredentialServiceIdentifier *identifier=identifiers.firstObject;
    if (identifiers.count!=1 || identifier.type!=ASCredentialServiceIdentifierTypeURL ||
        !KTOrigin(identifier.identifier,NO)) {
        _status.text=tr(@"A single HTTPS website is required.",@"仅支持单一 HTTPS 网站。",@"単一の HTTPS サイトに対応しています。");
        return;
    }
    _destination=[identifier.identifier copy];
    [self label:_oneTime ? tr(@"Fill a one-time code on",@"填入动态验证码的网站",@"確認コードの入力先") :
        tr(@"Fill on",@"填入网站",@"入力先")];
    [self label:KTOrigin(_destination,NO)].lineBreakMode=NSLineBreakByCharWrapping;
    [self label:tr(@"Vault server",@"密码库服务器",@"保管庫サーバー")];
    [self label:_server].lineBreakMode=NSLineBreakByCharWrapping;
    _email=[self field:tr(@"Email",@"邮箱",@"メールアドレス") secure:NO];
    _email.keyboardType=UIKeyboardTypeEmailAddress;
    _password=[self field:tr(@"Master password",@"主密码",@"マスターパスワード") secure:YES];
    _otp=[self field:tr(@"Authenticator code if enabled",@"动态验证码（如已启用）",@"認証コード（設定時）") secure:YES];
    _otp.textContentType=UITextContentTypeOneTimeCode;
    [self button:tr(@"Unlock for this request",@"仅解锁本次请求",@"今回のみロック解除") action:@selector(unlock:)];
}
- (void)unlock:(UIButton *)button {
    if (![self requestLive] || _configuring || _vault || ![_server isEqual:readRoot()]) return;
    NSString *email=[[_email.text stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet] lowercaseString];
    if (!email.length || !_password.text.length) return;
    [self.view endEditing:YES];
    button.enabled=NO;
    _email.enabled=_password.enabled=_otp.enabled=NO;
    _vault=[KTVault new];
    __weak KTCredentialProvider *provider=self;
    [_vault loadFrom:_server destination:_destination email:email password:_password.text code:_otp.text oneTime:_oneTime
           completion:^(NSArray *matches){ [provider show:matches]; }];
    _password.text=_otp.text=@"";
}
- (void)show:(NSArray<KTCandidate *> *)matches {
    if (![self requestLive]) {
        for (KTCandidate *item in matches) [item invalidate];
        return;
    }
    if (!matches) {
        _status.text=tr(@"Could not unlock. Cancel and check the server, credentials and code.",
                        @"无法解锁。请取消并核对服务器、账号密码和验证码。",
                        @"解除できません。キャンセルしてサーバー、認証情報、コードを確認してください。");
        return;
    }
    if (!matches.count) {
        _status.text=tr(@"No eligible login for this site.",@"没有符合条件的登录项。",@"該当するログイン情報がありません。");
        return;
    }
    _matches=matches;
    [self label:tr(@"Choose an account",@"选择账号",@"アカウントを選択")];
    for (NSUInteger i=0;i<matches.count;i++) [self button:matches[i].username action:@selector(selectAccount:)].tag=i;
}
- (void)selectAccount:(UIButton *)button {
    if (![self requestLive] || button.tag<0 || (NSUInteger)button.tag>=_matches.count || self.presentedViewController) return;
    KTCandidate *item=_matches[button.tag];
    NSString *site=KTOrigin(_destination,NO);
    if (!site) return;
    NSString *title=_oneTime ? tr(@"Fill a one-time code?",@"填入动态验证码？",@"確認コードを入力しますか？") :
        tr(@"Fill password?",@"填入密码？",@"パスワードを入力しますか？");
    UIAlertController *alert=[UIAlertController alertControllerWithTitle:title
         message:[NSString stringWithFormat:@"%@\n%@",site,item.username] preferredStyle:UIAlertControllerStyleAlert];
    [alert addAction:[UIAlertAction actionWithTitle:tr(@"Cancel",@"取消",@"キャンセル") style:UIAlertActionStyleCancel handler:nil]];
    __weak KTCredentialProvider *provider=self;
    [alert addAction:[UIAlertAction actionWithTitle:tr(@"Fill",@"填入",@"入力") style:UIAlertActionStyleDefault handler:^(UIAlertAction *action) {
        KTCredentialProvider *strong=provider;
        if (!strong || ![strong->_matches containsObject:item] || ![strong requestLive] ||
            ![strong->_server isEqual:readRoot()] || ![site isEqual:KTOrigin(strong->_destination,NO)]) return;
        if (strong->_oneTime) {
            if (@available(iOS 18.0, *)) {
                NSTimeInterval until=0;
                NSTimeInterval generated=NSDate.date.timeIntervalSince1970;
                NSString *code=[item approvedCodeAt:generated expires:&until];
                if (![strong requestLive]) return;
                if (!code.length) {
                    strong->_status.text=tr(@"Unsupported authenticator settings.",@"不支持此动态验证码配置。",@"この認証コードの設定には対応していません。");
                    return;
                }
                if (!KTCanDeliverCode(generated,NSDate.date.timeIntervalSince1970,until)) {
                    strong->_status.text=tr(@"Code about to expire. Choose again in a moment.",@"验证码即将过期，请稍后重新选择。",@"有効期限が近いため、少し待って選び直してください。");
                    return;
                }
                ASOneTimeCodeCredential *credential=[ASOneTimeCodeCredential credentialWithCode:code];
                [strong wipe];
                [strong.extensionContext completeOneTimeCodeRequestWithSelectedCredential:credential completionHandler:nil];
            } else [strong cancel];
            return;
        }
        NSString *password=[item approvedPassword];
        if (![strong requestLive]) return;
        if (!password.length) { [strong cancel]; return; }
        ASPasswordCredential *credential=[ASPasswordCredential credentialWithUser:item.username password:password];
        [strong wipe];
        [strong.extensionContext completeRequestWithSelectedCredential:credential completionHandler:nil];
    }]];
    [self presentViewController:alert animated:YES completion:nil];
}
@end
