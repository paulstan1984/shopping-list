export function createNativeSpeechRecognition(plugin) {
  let previousAbort = Promise.resolve();

  return class NativeSpeechRecognition {
    constructor() {
      this.lang = '';
      this.listeners = [];
      this.cancelled = false;
      this.ended = false;
      this.started = false;
      this.startInvoked = false;
      this.stopRequested = false;
    }

    async removeListeners() {
      await Promise.all(this.listeners.splice(0).map((listener) => listener.remove()));
    }

    finish() {
      if (this.ended) return;
      this.ended = true;
      this.removeListeners().catch((error) => console.error('Unable to remove voice listeners', error));
      if (!this.cancelled) this.onend?.();
    }

    start() {
      this.starting = this.startSession(previousAbort);
      return this.starting;
    }

    async startSession(previous) {
      await previous;
      if (this.cancelled) return;
      try {
        const events = {
          result: ({ text }) => {
            if (this.cancelled || this.ended || !text) return;
            const result = [{ transcript: text }];
            result.isFinal = true;
            this.onresult?.({ resultIndex: 0, results: [result] });
          },
          error: ({ code }) => {
            if (!this.cancelled && !this.ended) this.onerror?.({ error: code });
          },
          end: () => this.finish(),
        };
        for (const [name, callback] of Object.entries(events)) {
          const listener = await plugin.addListener(name, callback);
          this.listeners.push(listener);
          if (this.cancelled) {
            await this.removeListeners();
            return;
          }
        }
        this.startInvoked = true;
        await plugin.start({ language: this.lang });
        this.started = true;
        if (this.cancelled) await plugin.abort();
        else if (this.stopRequested && !this.ended) await plugin.stop();
      } catch (error) {
        await this.removeListeners();
        if (this.cancelled && error?.code === 'aborted') return;
        throw error;
      }
    }

    stop() {
      this.stopRequested = true;
      if (this.started && !this.ended) return plugin.stop();
      return Promise.resolve();
    }

    abort() {
      this.cancelled = true;
      const aborting = (async () => {
        if (this.startInvoked && !this.ended) await plugin.abort();
        await this.starting;
        await this.removeListeners();
      })();
      previousAbort = aborting.catch((error) => {
        console.error('Unable to cancel voice recognition', error);
      });
      return aborting;
    }
  };
}
