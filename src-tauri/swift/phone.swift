// The few system features the iPhone app needs: links, the share sheet, and a cover for the app switcher.
import UIKit

private func scene() -> UIWindowScene? {
    UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
}

/// Until the first touch the app's window is not the key window, so it cannot be found that way.
private func topController() -> UIViewController? {
    let windows = scene()?.windows ?? []
    var top = (windows.first(where: \.isKeyWindow) ?? windows.first)?.rootViewController
    while let next = top?.presentedViewController { top = next }
    return top
}

private var cover: UIWindow?
private var shareWindow: UIWindow?

/// iOS photographs the app when it goes to the background. A plain cover, above everything else, keeps notes out of that picture.
@_cdecl("phone_setup")
public func phoneSetup() {
    let center = NotificationCenter.default
    center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { _ in
        guard cover == nil, let scene = scene() else { return }
        let window = UIWindow(windowScene: scene)
        window.windowLevel = .alert + 1
        window.rootViewController = UIViewController()
        window.rootViewController?.view.backgroundColor = .systemBackground
        window.isHidden = false
        cover = window
    }
    center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in
        cover?.isHidden = true
        cover = nil
    }
}

@_cdecl("phone_open_url")
public func phoneOpenURL(_ url: UnsafePointer<CChar>) {
    guard let url = URL(string: String(cString: url)) else { return }
    DispatchQueue.main.async { UIApplication.shared.open(url) }
}

/// Shares one file, or asks where in Files to put a folder. The temporary copy is removed or moved away.
@_cdecl("phone_share")
public func phoneShare(_ path: UnsafePointer<CChar>, _ isFolder: Bool) {
    let url = URL(fileURLWithPath: String(cString: path), isDirectory: isFolder)
    DispatchQueue.main.async {
        if isFolder {
            topController()?.present(UIDocumentPickerViewController(forExporting: [url], asCopy: false), animated: true)
            return
        }
        // Shown from the app's own window, the sheet comes out narrow and cut off, so it gets a window of its own.
        guard let scene = scene() else { return }
        let previous = scene.windows.first(where: \.isKeyWindow)
        let window = UIWindow(windowScene: scene)
        let host = UIViewController()
        window.rootViewController = host
        window.makeKeyAndVisible()
        shareWindow = window
        let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        sheet.completionWithItemsHandler = { activity, done, _, _ in
            // A cancelled activity returns to the sheet, which is then still open.
            if activity != nil && !done { return }
            try? FileManager.default.removeItem(at: url)
            shareWindow?.isHidden = true
            shareWindow = nil
            previous?.makeKey()
        }
        // iPad shows a bubble, which needs a place to point at.
        sheet.popoverPresentationController?.sourceView = UIDevice.current.userInterfaceIdiom == .pad ? host.view : nil
        sheet.popoverPresentationController?.sourceRect = CGRect(x: host.view.bounds.midX, y: 60, width: 0, height: 0)
        host.present(sheet, animated: true)
    }
}
