import Foundation

struct LaunchContextResolver {
    enum ExplicitContext: Equatable {
        case automatic
        case loginItem
        case agentHotKey
        case agentWakeRecovery
        case user
    }

    private(set) var explicitContext: ExplicitContext
    private(set) var receivedDeepLink = false
    private(set) var consumedInitialActivation = false

    init(arguments: [String] = ProcessInfo.processInfo.arguments, environment: [String: String] = ProcessInfo.processInfo.environment) {
        if arguments.contains("--floatem-login-item") || environment["FLOATEM_LAUNCH_CONTEXT"] == "login" {
            explicitContext = .loginItem
        } else if arguments.contains(FloatemAgentXPC.agentLaunchArgument) {
            explicitContext = .agentHotKey
        } else if arguments.contains(FloatemAgentXPC.agentWakeRecoveryLaunchArgument) {
            explicitContext = .agentWakeRecovery
        } else if arguments.contains("--floatem-user-launch") || environment["FLOATEM_LAUNCH_CONTEXT"] == "user" {
            explicitContext = .user
        } else {
            explicitContext = .automatic
        }
    }

    mutating func markDeepLinkReceived() {
        receivedDeepLink = true
    }

    mutating func recordInitialOpenEvent(launchedAsLoginItem: Bool) {
        guard explicitContext == .automatic, !consumedInitialActivation else {
            return
        }
        explicitContext = launchedAsLoginItem ? .loginItem : .user
    }

    mutating func shouldShowAtDidFinish(isApplicationActive: Bool, launchAtLoginEnabled: Bool) -> Bool {
        guard !receivedDeepLink, !consumedInitialActivation else { return false }

        switch explicitContext {
        case .loginItem:
            guard launchAtLoginEnabled else {
                consumedInitialActivation = true
                return true
            }
            consumedInitialActivation = true
            return false
        case .agentHotKey:
            consumedInitialActivation = true
            return true
        case .agentWakeRecovery:
            consumedInitialActivation = true
            return false
        case .user:
            consumedInitialActivation = true
            return true
        case .automatic:
            // Accessory apps may never become active until a window is shown.
            // A login preference is not evidence that this launch was automatic;
            // only an explicit login event/argument suppresses presentation.
            consumedInitialActivation = true
            return true
        }
    }

    mutating func shouldShowForActivation(launchAtLoginEnabled: Bool) -> Bool {
        guard !receivedDeepLink, !consumedInitialActivation else {
            return false
        }
        if explicitContext == .agentHotKey || explicitContext == .agentWakeRecovery || (explicitContext == .loginItem && launchAtLoginEnabled) {
            consumedInitialActivation = true
            return false
        }
        consumedInitialActivation = true
        return true
    }
}
