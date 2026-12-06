(function (root) {
    'use strict';

    class WorkerPool {
        #concurrency;
        #queue = [];
        #active = 0;
        #stopped = false;
        #finished = false;
        #handlers = {};

        constructor({ concurrency }) {
            this.#concurrency = Math.max(1, Number(concurrency) || 1);
        }

        onDrain(handler) {
            this.#handlers.drain = handler;
            return this;
        }

        onError(handler) {
            this.#handlers.error = handler;
            return this;
        }

        onSettled(handler) {
            this.#handlers.settled = handler;
            return this;
        }

        push(work) {
            this.#queue.push(work);
            return this;
        }

        async #worker() {
            while (!this.#stopped) {
                const work = this.#queue.shift();
                if (!work) return;
                this.#active += 1;
                try {
                    await work();
                } catch (error) {
                    if (this.#handlers.error) this.#handlers.error(error);
                } finally {
                    this.#active -= 1;
                    if (this.#handlers.settled) this.#handlers.settled();
                    this.#drainIfIdle();
                }
            }
        }

        #drainIfIdle() {
            if (this.#stopped && this.#active === 0) {
                this.#drain();
                return;
            }
            if (!this.#stopped && this.#active === 0 && this.#queue.length === 0 && !this.#finished) {
                this.#finished = true;
                this.#drain();
            }
        }

        #drain() {
            const handler = this.#handlers.drain;
            this.#handlers.drain = null;
            if (handler) handler();
        }

        start() {
            const workers = [];
            for (let index = 0; index < this.#concurrency; index += 1) workers.push(this.#worker());
            return Promise.all(workers);
        }

        stop() {
            this.#stopped = true;
            this.#queue.length = 0;
            this.#drainIfIdle();
        }
    }

    root.FisherQueue = { WorkerPool };
})(typeof self !== 'undefined' ? self : globalThis);
