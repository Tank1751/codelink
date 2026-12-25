// Optional: listens to a piano connected by USB or Bluetooth MIDI.
class Midi {
  constructor() { this.name = ''; this.listener = null; this.onchange = null; }

  async connect() {
    if (!navigator.requestMIDIAccess) return 'This browser can\'t talk to a piano. Use Chrome.';
    try {
      this.access = await navigator.requestMIDIAccess();
    } catch { return 'Chrome was not allowed to use MIDI. You can change that in Chrome\'s site settings.'; }
    this.access.onstatechange = () => this.attach();
    this.attach();
    return this.name ? `Connected: ${this.name}` : 'No piano found. Check the cable, switch the piano on, then try again.';
  }

  /** Reconnect silently if permission was given earlier. */
  async restore() {
    try {
      const p = await navigator.permissions?.query({ name: 'midi' });
      if (p?.state === 'granted') await this.connect();
    } catch { /* not supported */ }
  }

  attach() {
    const inputs = [...this.access.inputs.values()].filter((i) => i.state !== 'disconnected');
    this.name = inputs.map((i) => i.name || 'Piano').join(', ');
    for (const i of inputs) i.onmidimessage = (e) => {
      const [s, m, v] = e.data;
      const hi = s & 0xf0;
      if (hi === 0x90 && v) this.listener?.(m, true);
      else if (hi === 0x80 || hi === 0x90) this.listener?.(m, false);
    };
    this.onchange?.();
  }
}
export const midi = new Midi();
