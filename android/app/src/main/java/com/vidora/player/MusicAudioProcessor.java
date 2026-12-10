package com.vidora.player;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.media3.common.C;
import androidx.media3.common.audio.AudioProcessor;
import androidx.media3.common.audio.BaseAudioProcessor;
import androidx.media3.common.util.UnstableApi;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;

/**
 * Lightweight, allocation-free Media3 PCM AudioProcessor implementing:
 * - True 10-band RBJ Peaking Parametric Equalizer (31 Hz .. 16 kHz)
 * - Preamp gain + ReplayGain attenuation with peak anti-clipping guard
 * - Soft-saturation limiter to prevent digital clipping
 * - Mono stereo summing and safe L/R attenuation balance
 * - Zero-permission real-time PCM visualizer tap (16 spectrum bands + 32 waveform bars)
 */
@UnstableApi
public final class MusicAudioProcessor extends BaseAudioProcessor {

    public static final int[] BAND_FREQUENCIES_HZ = new int[]{
        31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000
    };
    public static final int NUM_BANDS = 10;
    public static final int MIN_BAND_MB = -1200;
    public static final int MAX_BAND_MB = 1200;

    private static final double PEAKING_Q = 1.41421356;
    private static final int VIS_SPECTRUM_BINS = 16;
    private static final int VIS_WAVE_SAMPLES = 32;
    private static final int[] VIS_FREQS_HZ = new int[]{
        45, 70, 105, 160, 240, 360, 520, 760,
        1100, 1600, 2400, 3600, 5200, 7600, 10800, 14500
    };
    private static final int VIS_WINDOW_SAMPLES = 64;

    public interface VisualizerListener {
        void onVisualizerFrame(int[] spectrumBars, int[] waveformBars);
    }

    /**
     * Thread-safe snapshot of DSP configuration shared between MusicPlaybackService
     * and one or two active ExoPlayer audio pipelines (supports smooth crossfade).
     */
    public static final class DspConfig {
        public volatile boolean eqEnabled = false;
        public volatile float preampDb = 0f;
        public final int[] bandLevelsMb = new int[NUM_BANDS];
        public volatile float replayGainDb = 0f;
        public volatile float replayGainPeak = 1.0f;
        public volatile boolean replayGainActive = false;
        public volatile boolean monoEnabled = false;
        public volatile float balance = 0f; // -1.0 (Left) .. 0.0 (Center) .. +1.0 (Right)
        public volatile int bassFallbackStrength = 0; // Applied only when hardware BassBoost unsupported
        public volatile boolean visualizerActive = false;
        public volatile int configVersion = 1;

        public void bumpVersion() {
            configVersion++;
        }
    }

    private final DspConfig sharedConfig;
    private volatile VisualizerListener visualizerListener;

    private int appliedConfigVersion = -1;
    private int currentSampleRate = 44100;
    private int currentChannelCount = 2;

    // Biquad coefficients [band]
    private final double[] b0 = new double[NUM_BANDS];
    private final double[] b1 = new double[NUM_BANDS];
    private final double[] b2 = new double[NUM_BANDS];
    private final double[] a1 = new double[NUM_BANDS];
    private final double[] a2 = new double[NUM_BANDS];
    private final boolean[] bandBypassed = new boolean[NUM_BANDS];

    // Biquad filter states [channel (up to 8)][band]
    private static final int MAX_SUPPORTED_CHANNELS = 8;
    private final double[][] z1 = new double[MAX_SUPPORTED_CHANNELS][NUM_BANDS];
    private final double[][] z2 = new double[MAX_SUPPORTED_CHANNELS][NUM_BANDS];

    // Cached scalar DSP multipliers
    private float linearGain = 1.0f;
    private float leftChannelGain = 1.0f;
    private float rightChannelGain = 1.0f;
    private boolean monoMix = false;
    private boolean eqActive = false;

    // Lightweight visualizer ring accumulator (pre-allocated, zero GC)
    private final float[] visBuffer = new float[VIS_WINDOW_SAMPLES];
    private int visWriteIdx = 0;
    private long lastVisEmitMs = 0L;
    private final int[] visSpectrumOut = new int[VIS_SPECTRUM_BINS];
    private final int[] visWaveOut = new int[VIS_WAVE_SAMPLES];
    private final float[] smoothedSpectrum = new float[VIS_SPECTRUM_BINS];
    private final double[] goertzelCoeff = new double[VIS_SPECTRUM_BINS];
    private int goertzelSampleRate = -1;

    public MusicAudioProcessor(@NonNull DspConfig sharedConfig) {
        this.sharedConfig = sharedConfig;
    }

    public void setVisualizerListener(@Nullable VisualizerListener listener) {
        this.visualizerListener = listener;
    }

    @NonNull
    @Override
    protected AudioFormat onConfigure(@NonNull AudioFormat inputAudioFormat)
        throws UnhandledAudioFormatException {
        if (inputAudioFormat.encoding != C.ENCODING_PCM_16BIT
            && inputAudioFormat.encoding != C.ENCODING_PCM_FLOAT) {
            throw new UnhandledAudioFormatException(inputAudioFormat);
        }
        if (inputAudioFormat.channelCount <= 0 || inputAudioFormat.channelCount > MAX_SUPPORTED_CHANNELS) {
            throw new UnhandledAudioFormatException(inputAudioFormat);
        }
        currentSampleRate = Math.max(8000, inputAudioFormat.sampleRate);
        currentChannelCount = inputAudioFormat.channelCount;
        appliedConfigVersion = -1; // Force coefficient recompute for new sampleRate
        syncCoefficientsIfNeeded();
        return inputAudioFormat;
    }

    @Override
    protected void onFlush() {
        clearFilterState();
        visWriteIdx = 0;
    }

    @Override
    protected void onReset() {
        clearFilterState();
        visWriteIdx = 0;
        appliedConfigVersion = -1;
    }

    private void clearFilterState() {
        for (int c = 0; c < MAX_SUPPORTED_CHANNELS; c++) {
            for (int b = 0; b < NUM_BANDS; b++) {
                z1[c][b] = 0.0;
                z2[c][b] = 0.0;
            }
        }
    }

    private void syncCoefficientsIfNeeded() {
        int ver = sharedConfig.configVersion;
        if (ver == appliedConfigVersion && goertzelSampleRate == currentSampleRate) {
            return;
        }
        appliedConfigVersion = ver;

        eqActive = sharedConfig.eqEnabled;
        monoMix = sharedConfig.monoEnabled;

        float bal = Math.max(-1f, Math.min(1f, sharedConfig.balance));
        leftChannelGain = bal > 0f ? (1f - bal) : 1f;
        rightChannelGain = bal < 0f ? (1f + bal) : 1f;

        float totalDb = (eqActive ? sharedConfig.preampDb : 0f)
            + (sharedConfig.replayGainActive ? sharedConfig.replayGainDb : 0f);
        float gain = (float) Math.pow(10.0, totalDb / 20.0);
        if (sharedConfig.replayGainActive && sharedConfig.replayGainPeak > 0.01f) {
            float peakCeiling = 0.98f / sharedConfig.replayGainPeak;
            if (gain > peakCeiling) {
                gain = peakCeiling;
            }
        }
        // Cap linear gain cleanly below excessive headroom distortion
        linearGain = Math.max(0.05f, Math.min(4.0f, gain));

        for (int b = 0; b < NUM_BANDS; b++) {
            int mb = sharedConfig.bandLevelsMb[b];
            if (b <= 1 && sharedConfig.bassFallbackStrength > 0 && sharedConfig.eqEnabled) {
                mb += (int) ((b == 0 ? 450f : 280f) * (sharedConfig.bassFallbackStrength / 1000f));
            }
            mb = Math.max(MIN_BAND_MB, Math.min(MAX_BAND_MB, mb));
            double dbGain = eqActive ? (mb / 100.0) : 0.0;
            double freq = BAND_FREQUENCIES_HZ[b];
            if (Math.abs(dbGain) < 0.05 || freq >= currentSampleRate * 0.45) {
                bandBypassed[b] = true;
                b0[b] = 1.0;
                b1[b] = 0.0;
                b2[b] = 0.0;
                a1[b] = 0.0;
                a2[b] = 0.0;
            } else {
                bandBypassed[b] = false;
                computePeakingFilter(b, freq, currentSampleRate, PEAKING_Q, dbGain);
            }
        }

        if (goertzelSampleRate != currentSampleRate) {
            goertzelSampleRate = currentSampleRate;
            for (int k = 0; k < VIS_SPECTRUM_BINS; k++) {
                double f = Math.min(VIS_FREQS_HZ[k], currentSampleRate * 0.46);
                double omega = 2.0 * Math.PI * f / currentSampleRate;
                goertzelCoeff[k] = 2.0 * Math.cos(omega);
            }
        }
    }

    private void computePeakingFilter(int idx, double freq, int sampleRate, double q, double dbGain) {
        double a = Math.pow(10.0, dbGain / 40.0);
        double w0 = 2.0 * Math.PI * freq / sampleRate;
        double cosW0 = Math.cos(w0);
        double sinW0 = Math.sin(w0);
        double alpha = sinW0 / (2.0 * q);

        double nb0 = 1.0 + alpha * a;
        double nb1 = -2.0 * cosW0;
        double nb2 = 1.0 - alpha * a;
        double na0 = 1.0 + alpha / a;
        double na1 = -2.0 * cosW0;
        double na2 = 1.0 - alpha / a;

        b0[idx] = nb0 / na0;
        b1[idx] = nb1 / na0;
        b2[idx] = nb2 / na0;
        a1[idx] = na1 / na0;
        a2[idx] = na2 / na0;
    }

    @Override
    public void queueInput(@NonNull ByteBuffer inputBuffer) {
        if (!inputBuffer.hasRemaining()) return;
        syncCoefficientsIfNeeded();

        boolean needsDsp = eqActive
            || monoMix
            || Math.abs(leftChannelGain - 1f) > 0.005f
            || Math.abs(rightChannelGain - 1f) > 0.005f
            || Math.abs(linearGain - 1f) > 0.005f;
        boolean captureVis = sharedConfig.visualizerActive && visualizerListener != null;

        int remaining = inputBuffer.remaining();
        ByteBuffer out = replaceOutputBuffer(remaining);
        out.order(ByteOrder.nativeOrder());
        inputBuffer.order(ByteOrder.nativeOrder());

        if (!needsDsp && !captureVis) {
            out.put(inputBuffer);
            out.flip();
            return;
        }

        int channels = inputAudioFormat.channelCount;
        boolean isFloat = inputAudioFormat.encoding == C.ENCODING_PCM_FLOAT;
        int bytesPerSample = isFloat ? 4 : 2;
        int frameBytes = channels * bytesPerSample;
        int frames = remaining / frameBytes;

        for (int f = 0; f < frames; f++) {
            float left = 0f;
            float right = 0f;

            if (channels == 2) {
                float sL = isFloat ? inputBuffer.getFloat() : (inputBuffer.getShort() / 32768.0f);
                float sR = isFloat ? inputBuffer.getFloat() : (inputBuffer.getShort() / 32768.0f);
                if (needsDsp) {
                    if (eqActive) {
                        sL = applyEqBands(0, sL);
                        sR = applyEqBands(1, sR);
                    }
                    sL *= linearGain;
                    sR *= linearGain;
                    if (monoMix) {
                        float m = 0.5f * (sL + sR);
                        sL = m;
                        sR = m;
                    }
                    sL = softLimit(sL * leftChannelGain);
                    sR = softLimit(sR * rightChannelGain);
                }
                left = sL;
                right = sR;
                writeSample(out, left, isFloat);
                writeSample(out, right, isFloat);
            } else {
                float sum = 0f;
                for (int c = 0; c < channels; c++) {
                    float s = isFloat ? inputBuffer.getFloat() : (inputBuffer.getShort() / 32768.0f);
                    if (needsDsp) {
                        if (eqActive) {
                            s = applyEqBands(c, s);
                        }
                        s = softLimit(s * linearGain);
                    }
                    sum += s;
                    writeSample(out, s, isFloat);
                }
                left = sum / channels;
                right = left;
            }

            if (captureVis && (f & 3) == 0) {
                visBuffer[visWriteIdx] = 0.5f * (left + right);
                visWriteIdx = (visWriteIdx + 1) % VIS_WINDOW_SAMPLES;
            }
        }

        // Copy any trailing partial bytes safely if present
        while (inputBuffer.hasRemaining()) {
            out.put(inputBuffer.get());
        }
        out.flip();

        if (captureVis) {
            maybeEmitVisualizerFrame();
        }
    }

    private float applyEqBands(int channel, float sample) {
        double x = sample;
        for (int b = 0; b < NUM_BANDS; b++) {
            if (bandBypassed[b]) continue;
            double y = b0[b] * x + z1[channel][b];
            double nz1 = b1[b] * x - a1[b] * y + z2[channel][b];
            double nz2 = b2[b] * x - a2[b] * y;
            // Guard against NaN / denormals
            z1[channel][b] = Math.abs(nz1) < 1e-18 ? 0.0 : nz1;
            z2[channel][b] = Math.abs(nz2) < 1e-18 ? 0.0 : nz2;
            x = y;
        }
        return (float) x;
    }

    private static float softLimit(float x) {
        if (x > 0.94f) {
            return 0.94f + 0.059f * (float) Math.tanh((x - 0.94f) / 0.15f);
        }
        if (x < -0.94f) {
            return -0.94f + 0.059f * (float) Math.tanh((x + 0.94f) / 0.15f);
        }
        return x;
    }

    private static void writeSample(ByteBuffer out, float sample, boolean isFloat) {
        if (isFloat) {
            out.putFloat(Math.max(-1.0f, Math.min(1.0f, sample)));
        } else {
            int pcm = Math.round(sample * 32767.0f);
            if (pcm > 32767) pcm = 32767;
            else if (pcm < -32768) pcm = -32768;
            out.putShort((short) pcm);
        }
    }

    private void maybeEmitVisualizerFrame() {
        VisualizerListener listener = visualizerListener;
        if (listener == null) return;
        long now = System.currentTimeMillis();
        if (now - lastVisEmitMs < 55L) return; // ~18 FPS throttle
        lastVisEmitMs = now;

        for (int i = 0; i < VIS_WAVE_SAMPLES; i++) {
            int idx = (visWriteIdx + i * (VIS_WINDOW_SAMPLES / VIS_WAVE_SAMPLES)) % VIS_WINDOW_SAMPLES;
            int scaled = Math.round(visBuffer[idx] * 100f);
            visWaveOut[i] = Math.max(-100, Math.min(100, scaled));
        }

        // Goertzel magnitude per frequency bin over decimated 64-sample ring
        for (int k = 0; k < VIS_SPECTRUM_BINS; k++) {
            double coeff = goertzelCoeff[k];
            double s0 = 0.0, s1 = 0.0, s2 = 0.0;
            for (int n = 0; n < VIS_WINDOW_SAMPLES; n++) {
                double sample = visBuffer[(visWriteIdx + n) % VIS_WINDOW_SAMPLES];
                s0 = sample + coeff * s1 - s2;
                s2 = s1;
                s1 = s0;
            }
            double power = s1 * s1 + s2 * s2 - coeff * s1 * s2;
            float mag = (float) Math.sqrt(Math.max(0.0, power)) / (VIS_WINDOW_SAMPLES * 0.25f);
            float norm = Math.max(0f, Math.min(1f, mag * (0.85f + k * 0.06f)));
            smoothedSpectrum[k] = smoothedSpectrum[k] * 0.45f + norm * 0.55f;
            visSpectrumOut[k] = Math.min(100, Math.round(smoothedSpectrum[k] * 100f));
        }

        listener.onVisualizerFrame(visSpectrumOut.clone(), visWaveOut.clone());
    }
}
