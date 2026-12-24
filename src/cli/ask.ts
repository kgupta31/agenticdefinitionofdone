// The real "ask one question, get one line" used by `label` and the first-run offer, with streams passed in so a
// test can drive it. Closed input with no answer resolves 'q' (quit), and an answer is never overwritten by that.

import { createInterface } from 'node:readline';

export function makeAsk(input: NodeJS.ReadableStream, output: NodeJS.WritableStream): (question: string) => Promise<string> {
  return (question) =>
    new Promise((resolve) => {
      let settled = false;
      const done = (v: string) => {
        if (settled) return;
        settled = true;
        resolve(v);
      };
      const rl = createInterface({ input, output });
      rl.on('close', () => done('q'));
      rl.question(question, (a) => {
        done(a); // resolve first: close() below fires the close handler, which must not win
        rl.close();
      });
    });
}
