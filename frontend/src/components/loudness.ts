// Perceived loudness of what is playing, from a Web Audio analyser's spectrum.
//
// As Meyda computes it (its "total loudness", meyda/src/extractors/loudness.ts, MIT): the
// spectrum split into 24 equal steps of the Bark scale (how the ear spaces frequencies),
// the amplitudes of each band summed and compressed (power 0.23, as the ear does), then
// added up. It follows the sections of a song about twice as sharply as a plain average of
// the spectrum. Meyda takes its own FFT of a Hann-windowed buffer, not normalised; the
// analyser's is Blackman-windowed and divided by its size: its amplitudes are scaled back
// (checked on songs of the library: within 2% of Meyda's values).
//
// (Spectral flux was tried too, Meyda's being broken: it did not help tell calm parts from
// intense ones, see intensity.ts.)

export const NUMBER_OF_BARK_BANDS = 24;
/** Hann's coherent gain (0.5) over Blackman's (0.42): the analyser's window to Meyda's. */
const WINDOW_GAIN = 0.5 / 0.42;

/** The first bin of each Bark band (and the end), as Meyda splits them. */
export function barkLimits(binCount: number, sampleRate: number, bands = NUMBER_OF_BARK_BANDS): Int32Array {
  const bufferSize = binCount * 2;
  const bark = (i: number) => {
    const frequency = (i * sampleRate) / bufferSize;
    return 13 * Math.atan(frequency / 1315.8) + 3.5 * Math.atan((frequency / 7518) ** 2);
  };
  const top = bark(binCount - 1);
  const limits = new Int32Array(bands + 1);
  let band = 1;
  let bandEnd = top / bands;
  for (let i = 0; i < binCount; i++) {
    while (bark(i) > bandEnd && band < bands) {
      limits[band++] = i;
      bandEnd = (band * top) / bands;
    }
  }
  limits[bands] = binCount - 1;
  return limits;
}

/** Perceived loudness (about 25 to 75 on music) of an analyser's spectrum. */
export class PerceivedLoudness {
  private readonly limits: Int32Array;
  private readonly scale: number;

  constructor(binCount: number, sampleRate: number) {
    this.limits = barkLimits(binCount, sampleRate);
    this.scale = binCount * 2 * WINDOW_GAIN;
  }

  /** `decibels`: the analyser's spectrum (getFloatFrequencyData; -Infinity: silence). */
  of(decibels: Float32Array): number {
    let loudness = 0;
    for (let band = 0; band < NUMBER_OF_BARK_BANDS; band++) {
      let sum = 0;
      for (let i = this.limits[band] ?? 0; i < (this.limits[band + 1] ?? 0); i++) {
        const db = decibels[i] ?? -Infinity;
        if (Number.isFinite(db)) sum += 10 ** (db / 20) * this.scale;
      }
      loudness += sum ** 0.23;
    }
    return loudness;
  }
}
