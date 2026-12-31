// The app's side of the local agent: check who is listening before a password
// is written to the socket, and register the agent with macOS.
#import <Foundation/Foundation.h>
#import <Security/Security.h>
#import <ServiceManagement/ServiceManagement.h>
#import <sys/socket.h>
#import <sys/un.h>
#import <bsm/libbsm.h>

int32_t keytomo_agent_peer(int32_t fd) {
    @autoreleasepool {
        audit_token_t token;
        socklen_t size = sizeof token;
        if (getsockopt(fd, SOL_LOCAL, LOCAL_PEERTOKEN, &token, &size) != 0) return 0;
        NSDictionary *attributes = @{(__bridge id)kSecGuestAttributeAudit: [NSData dataWithBytes:&token length:sizeof token]};
        SecCodeRef code = NULL;
        SecRequirementRef requirement = NULL;
        CFStringRef text = CFSTR("anchor apple generic and identifier \"com.leeguooooo.keytomo.agent\" and "
            "certificate leaf[subject.OU] = \"6ZPXG4KVVS\" and "
            "!(entitlement[\"com.apple.security.get-task-allow\"] exists)");
        BOOL good = SecCodeCopyGuestWithAttributes(NULL, (__bridge CFDictionaryRef)attributes, kSecCSDefaultFlags, &code) == errSecSuccess
            && SecRequirementCreateWithString(text, kSecCSDefaultFlags, &requirement) == errSecSuccess
            && SecCodeCheckValidity(code, kSecCSDefaultFlags, requirement) == errSecSuccess;
        if (code) CFRelease(code);
        if (requirement) CFRelease(requirement);
        return good;
    }
}

// 1: running or registered. 2: the owner has to allow it in System Settings. 0: failed.
int32_t keytomo_agent_register(int32_t on) {
    @autoreleasepool {
        SMAppService *service = [SMAppService agentServiceWithPlistName:@"com.leeguooooo.keytomo.agent.plist"];
        if (!on) return [service unregisterAndReturnError:NULL] || service.status != SMAppServiceStatusEnabled;
        if (service.status != SMAppServiceStatusEnabled) [service registerAndReturnError:NULL];
        if (service.status == SMAppServiceStatusRequiresApproval) {
            [SMAppService openSystemSettingsLoginItems];
            return 2;
        }
        return service.status == SMAppServiceStatusEnabled;
    }
}
