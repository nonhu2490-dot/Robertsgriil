let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new AudioCtx();
  }
  return sharedAudioCtx;
}

export async function unlockOrderSound(): Promise<void> {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
  } catch {
    // Ignore audio unlock restrictions silently
  }
}

function playSingleBellStrike(ctx: AudioContext, startTime: number, volume: number): void {
  // Metallic restaurant service bell partials
  const partials = [
    { freq: 1046.5, gain: 0.45, decay: 0.9 },
    { freq: 2093.0, gain: 0.28, decay: 0.7 },
    { freq: 2793.8, gain: 0.16, decay: 0.5 },
    { freq: 4186.0, gain: 0.08, decay: 0.32 },
  ];

  for (const p of partials) {
    const osc = ctx.createOscillator();
    const gainNode = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(p.freq, startTime);

    gainNode.gain.setValueAtTime(0.0001, startTime);
    gainNode.gain.linearRampToValueAtTime(p.gain * volume, startTime + 0.008);
    gainNode.gain.exponentialRampToValueAtTime(0.0001, startTime + p.decay);

    osc.connect(gainNode);
    gainNode.connect(ctx.destination);
    osc.start(startTime);
    osc.stop(startTime + p.decay + 0.05);
  }
}

/**
 * Plays an attention-grabbing triple restaurant bell chime ("ding-ding-ding!")
 * when a new order arrives in real time.
 */
export async function playOrderBell(volume = 0.85): Promise<boolean> {
  try {
    const ctx = getAudioContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    const now = ctx.currentTime + 0.02;
    playSingleBellStrike(ctx, now, volume);
    playSingleBellStrike(ctx, now + 0.28, volume);
    playSingleBellStrike(ctx, now + 0.56, Math.min(1, volume * 1.1));
    return true;
  } catch {
    return false;
  }
}
