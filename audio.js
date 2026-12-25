// 받은 소리를 조금만 모아 재생한다. 너무 쌓이면 버려 지연을 줄인다. (src/audio.rs의 Jitter와 같은 방식)
class Player extends AudioWorkletProcessor {
  constructor() {
    super();
    this.q = [];
    this.n = 0;
    this.at = 0;
    this.on = false;
    this.port.onmessage = (e) => {
      this.q.push(new Int16Array(e.data));
      this.n += 240;
      while (this.n > 2880) {
        this.q.shift();
        this.at = 0;
        this.n -= 240;
      }
    };
  }
  process(_, out) {
    const [l, r] = out[0];
    if (!this.on && this.n < 960) return true;
    this.on = true;
    for (let i = 0; i < l.length; i++) {
      const b = this.q[0];
      if (!b) {
        this.on = false;
        this.n = 0;
        break;
      }
      l[i] = b[this.at * 2] / 32768;
      (r ?? l)[i] = b[this.at * 2 + 1] / 32768;
      if (++this.at === b.length / 2) {
        this.q.shift();
        this.n -= 240;
        this.at = 0;
      }
    }
    return true;
  }
}
registerProcessor("player", Player);
