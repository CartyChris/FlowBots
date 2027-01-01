import { Component, type ReactNode } from "react";

/** Keeps one broken screen from blanking the whole app, and offers a way on. */
export class ErrorBoundary extends Component<
  { children: ReactNode; onClose?: () => void },
  { error: Error | null }
> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override render() {
    if (!this.state.error) return this.props.children;
    const { onClose } = this.props;
    // After an update, a screen that was not loaded yet can point at a file that no longer exists.
    const outdated = /dynamically imported module|importing a module|module script/i.test(
      this.state.error.message,
    );
    return (
      <div
        role="alert"
        className="fixed inset-0 z-[110] grid place-items-center bg-[#050506]/92 p-6 text-center"
      >
        <div className="max-w-[420px]">
          <h2 className="text-[20px] font-medium text-[#F1F1F2]">
            {outdated ? "FlowBots was updated" : "This screen ran into a problem"}
          </h2>
          <p className="mt-2 text-[14px] leading-6 text-[#9A9AA0]">
            {outdated
              ? "Reload to use the new version. Your chats and drafts are safe."
              : "Your chats and drafts are safe. Reload to carry on."}
          </p>
          <div className="mt-5 flex justify-center gap-3">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-[11px] bg-[#F1F1EF] px-5 py-2.5 text-[#17171A]"
            >
              Reload
            </button>
            {onClose ? (
              <button
                type="button"
                onClick={() => {
                  this.setState({ error: null });
                  onClose();
                }}
                className="rounded-[11px] border border-[#2C2C31] px-5 py-2.5 text-[#C9C9CE]"
              >
                Close
              </button>
            ) : null}
          </div>
        </div>
      </div>
    );
  }
}
