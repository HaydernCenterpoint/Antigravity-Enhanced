import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const AUDIO_HELPER_FILENAME = 'atelier-audio-tap.exe';
export const AUDIO_BAND_COUNT = 64;
export const AUDIO_BANDS128_COUNT = 128;

// Self-contained C# 5 (.NET Framework 4.x built-in csc.exe) Windows Core Audio WASAPI Loopback
// capture & radix-2 FFT spectrum analyzer. Zero external DLLs, zero microphone permissions needed.
const AUDIO_HELPER_CS_SOURCE = `using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace AtelierAudioTap {
  [StructLayout(LayoutKind.Sequential, Pack = 1)]
  internal struct WAVEFORMATEX {
    public ushort wFormatTag;
    public ushort nChannels;
    public uint nSamplesPerSec;
    public uint nAvgBytesPerSec;
    public ushort nBlockAlign;
    public ushort wBitsPerSample;
    public ushort cbSize;
  }

  [StructLayout(LayoutKind.Sequential, Pack = 1)]
  internal struct WAVEFORMATEXTENSIBLE {
    public WAVEFORMATEX Format;
    public ushort wValidBitsPerSample;
    public uint dwChannelMask;
    public Guid SubFormat;
  }

  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
  internal class MMDeviceEnumeratorComObject {
  }

  [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("A95664D2-9614-4F35-A746-DE8DB63617E6")]
  internal interface IMMDeviceEnumerator {
    [PreserveSig]
    int EnumAudioEndpoints(int dataFlow, uint dwStateMask, out IntPtr ppDevices);

    [PreserveSig]
    int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppEndpoint);

    [PreserveSig]
    int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string pwstrId, out IMMDevice ppDevice);

    [PreserveSig]
    int RegisterEndpointNotificationCallback(IntPtr pClient);

    [PreserveSig]
    int UnregisterEndpointNotificationCallback(IntPtr pClient);
  }

  [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("D666063F-1587-4E43-81F1-B948E807363F")]
  internal interface IMMDevice {
    [PreserveSig]
    int Activate(ref Guid iid, uint dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);

    [PreserveSig]
    int OpenPropertyStore(uint stgmAccess, out IntPtr ppProperties);

    [PreserveSig]
    int GetId([MarshalAs(UnmanagedType.LPWStr)] out string ppstrId);

    [PreserveSig]
    int GetState(out uint pdwState);
  }

  [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2")]
  internal interface IAudioClient {
    [PreserveSig]
    int Initialize(int shareMode, uint streamFlags, long hnsBufferDuration, long hnsPeriodicity, IntPtr pFormat, IntPtr audioSessionGuid);

    [PreserveSig]
    int GetBufferSize(out uint pNumBufferFrames);

    [PreserveSig]
    int GetStreamLatency(out long phnsLatency);

    [PreserveSig]
    int GetCurrentPadding(out uint pNumPaddingFrames);

    [PreserveSig]
    int IsFormatSupported(int shareMode, IntPtr pFormat, out IntPtr ppClosestMatch);

    [PreserveSig]
    int GetMixFormat(out IntPtr ppDeviceFormat);

    [PreserveSig]
    int GetDevicePeriod(out long phnsDefaultDevicePeriod, out long phnsMinimumDevicePeriod);

    [PreserveSig]
    int Start();

    [PreserveSig]
    int Stop();

    [PreserveSig]
    int Reset();

    [PreserveSig]
    int SetEventHandle(IntPtr eventHandle);

    [PreserveSig]
    int GetService(ref Guid riid, [MarshalAs(UnmanagedType.IUnknown)] out object ppv);
  }

  [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317")]
  internal interface IAudioCaptureClient {
    [PreserveSig]
    int GetBuffer(out IntPtr ppData, out uint pNumFramesToRead, out uint pdwFlags, out ulong pu64DevicePosition, out ulong pu64QPCPosition);

    [PreserveSig]
    int ReleaseBuffer(uint numFramesRead);

    [PreserveSig]
    int GetNextPacketSize(out uint pNumFramesInNextPacket);
  }

  internal sealed class SpectrumAnalyzer {
    public const int FFT_SIZE = 1024;
    public const int HALF_FFT = FFT_SIZE / 2;
    public const int BAND_COUNT = 64;
    private const double NOISE_FLOOR_RMS = 0.0012;
    private const double SILENCE_TIMEOUT_MS = 1200.0;

    private readonly float[] _ringL = new float[FFT_SIZE];
    private readonly float[] _ringR = new float[FFT_SIZE];
    private int _ringPos = 0;

    private readonly int[] _bitRev = new int[FFT_SIZE];
    private readonly double[] _window = new double[FFT_SIZE];
    private readonly double[] _reL = new double[FFT_SIZE];
    private readonly double[] _imL = new double[FFT_SIZE];
    private readonly double[] _reR = new double[FFT_SIZE];
    private readonly double[] _imR = new double[FFT_SIZE];
    private readonly double[] _magL = new double[HALF_FFT];
    private readonly double[] _magR = new double[HALF_FFT];

    private int _mappedSampleRate = 0;
    private readonly double[] _bandBinLo = new double[BAND_COUNT];
    private readonly double[] _bandBinHi = new double[BAND_COUNT];
    private readonly double[] _bandBinMid = new double[BAND_COUNT];
    private readonly double[] _bandWeight = new double[BAND_COUNT];

    private readonly double[] _rawBandsL = new double[BAND_COUNT];
    private readonly double[] _rawBandsR = new double[BAND_COUNT];
    private readonly double[] _smoothBandsL = new double[BAND_COUNT];
    private readonly double[] _smoothBandsR = new double[BAND_COUNT];
    private readonly double[] _prevRawMono = new double[BAND_COUNT];
    private readonly double[] _outBands = new double[BAND_COUNT];
    private readonly double[] _outBands128 = new double[BAND_COUNT * 2];

    private double _agcPeak = 0.08;
    private double _smoothRms = 0.0;
    private double _smoothBass = 0.0;
    private double _smoothMid = 0.0;
    private double _smoothTreble = 0.0;
    private double _avgBeatEnergy = 0.0;
    private double _prevBeatEnergy = 0.0;
    private double _beatEnv = 0.0;
    private long _lastAudibleMs = -100000;
    private bool _hasSeenAudible = false;

    private readonly StringBuilder _jsonBuf = new StringBuilder(2048);

    public bool LastActive { get; private set; }

    public SpectrumAnalyzer() {
      int bits = 0;
      for (int n = FFT_SIZE; n > 1; n >>= 1) bits++;
      for (int i = 0; i < FFT_SIZE; i++) {
        int x = i;
        int r = 0;
        for (int b = 0; b < bits; b++) {
          r = (r << 1) | (x & 1);
          x >>= 1;
        }
        _bitRev[i] = r;
        _window[i] = 0.5 * (1.0 - Math.Cos((2.0 * Math.PI * i) / (FFT_SIZE - 1)));
      }
      EnsureBandMap(48000);
    }

    public void ResetBuffers() {
      Array.Clear(_ringL, 0, FFT_SIZE);
      Array.Clear(_ringR, 0, FFT_SIZE);
      _ringPos = 0;
    }

    public void PushSample(float left, float right) {
      if (float.IsNaN(left) || float.IsInfinity(left)) left = 0.0f;
      if (float.IsNaN(right) || float.IsInfinity(right)) right = 0.0f;
      if (left > 4.0f) left = 4.0f;
      else if (left < -4.0f) left = -4.0f;
      if (right > 4.0f) right = 4.0f;
      else if (right < -4.0f) right = -4.0f;
      _ringL[_ringPos] = left;
      _ringR[_ringPos] = right;
      _ringPos = (_ringPos + 1) & (FFT_SIZE - 1);
    }

    public void PushSilence(int sampleCount) {
      int count = Math.Min(sampleCount, FFT_SIZE);
      for (int i = 0; i < count; i++) {
        _ringL[_ringPos] = 0.0f;
        _ringR[_ringPos] = 0.0f;
        _ringPos = (_ringPos + 1) & (FFT_SIZE - 1);
      }
    }

    private void EnsureBandMap(int sampleRate) {
      int clampedRate = Math.Max(8000, Math.Min(384000, sampleRate));
      if (clampedRate == _mappedSampleRate) return;
      _mappedSampleRate = clampedRate;

      double fMin = 30.0;
      double fMax = Math.Min(16000.0, clampedRate * 0.46);
      if (fMax <= fMin * 4.0) fMax = fMin * 4.0;
      double ratio = fMax / fMin;
      double hzPerBin = (double)clampedRate / FFT_SIZE;

      for (int b = 0; b < BAND_COUNT; b++) {
        double fLo = fMin * Math.Pow(ratio, (double)b / BAND_COUNT);
        double fHi = fMin * Math.Pow(ratio, (double)(b + 1) / BAND_COUNT);
        double fMid = Math.Sqrt(fLo * fHi);

        _bandBinLo[b] = fLo / hzPerBin;
        _bandBinHi[b] = fHi / hzPerBin;
        _bandBinMid[b] = fMid / hzPerBin;
        _bandWeight[b] = ComputeMusicalWeight(fMid);
      }
    }

    // Combines IEC A-weighting perceptual sensitivity with musical pink-noise tilt
    // so sub-bass stays punchy while mids and treble stay vivid without harsh hiss.
    private static double ComputeMusicalWeight(double freq) {
      double f2 = freq * freq;
      double aNum = 12194.0 * 12194.0 * f2 * f2;
      double aDen = (f2 + 20.6 * 20.6)
        * Math.Sqrt((f2 + 107.7 * 107.7) * (f2 + 737.9 * 737.9))
        * (f2 + 12194.0 * 12194.0);
      double aWeight = aDen > 0.0 ? (aNum / aDen) / 0.7943 : 1.0;

      double pinkTilt = Math.Pow(Math.Max(30.0, freq) / 280.0, 0.32);
      double blended = 0.55 * pinkTilt + 0.45 * (0.55 + 0.85 * aWeight);
      if (freq > 12000.0) {
        double rolloff = Math.Max(0.65, 1.0 - ((freq - 12000.0) / 14000.0));
        blended *= rolloff;
      }
      return Math.Max(0.55, Math.Min(2.4, blended));
    }

    private void RunFft(double[] re, double[] im, double[] mag) {
      for (int i = 0; i < FFT_SIZE; i++) {
        int j = _bitRev[i];
        if (i < j) {
          double tr = re[i]; re[i] = re[j]; re[j] = tr;
          double ti = im[i]; im[i] = im[j]; im[j] = ti;
        }
      }

      for (int len = 2; len <= FFT_SIZE; len <<= 1) {
        int half = len >> 1;
        double ang = -2.0 * Math.PI / len;
        double wLenRe = Math.Cos(ang);
        double wLenIm = Math.Sin(ang);
        for (int i = 0; i < FFT_SIZE; i += len) {
          double wRe = 1.0;
          double wIm = 0.0;
          for (int j = 0; j < half; j++) {
            int u = i + j;
            int v = u + half;
            double vr = re[v] * wRe - im[v] * wIm;
            double vi = re[v] * wIm + im[v] * wRe;
            re[v] = re[u] - vr;
            im[v] = im[u] - vi;
            re[u] += vr;
            im[u] += vi;
            double nextWRe = wRe * wLenRe - wIm * wLenIm;
            wIm = wRe * wLenIm + wIm * wLenRe;
            wRe = nextWRe;
          }
        }
      }

      // Single-sided magnitude normalized for Hann window coherent gain (0.5)
      double norm = 4.0 / FFT_SIZE;
      mag[0] = 0.0;
      for (int k = 1; k < HALF_FFT; k++) {
        double m = Math.Sqrt(re[k] * re[k] + im[k] * im[k]) * norm;
        mag[k] = m;
      }
    }

    private void MapMagnitudeToBands(double[] mag, double[] rawBands) {
      int maxBin = HALF_FFT - 1;
      for (int b = 0; b < BAND_COUNT; b++) {
        double lo = _bandBinLo[b];
        double hi = _bandBinHi[b];
        double mid = _bandBinMid[b];
        int kLo = (int)Math.Floor(lo);
        int kHi = (int)Math.Ceiling(hi);
        double val = 0.0;

        if (hi - lo < 1.15 || kHi <= kLo) {
          // Sub-bin low-frequency interpolation (skip DC bin 0 cleanly)
          if (mid <= 1.0) {
            double atten = Math.Max(0.15, mid);
            val = mag[1] * atten;
          } else {
            int k0 = Math.Max(1, Math.Min(maxBin - 1, (int)Math.Floor(mid)));
            double frac = Math.Max(0.0, Math.Min(1.0, mid - k0));
            val = mag[k0] * (1.0 - frac) + mag[k0 + 1] * frac;
          }
        } else {
          int start = Math.Max(1, Math.Min(maxBin, kLo));
          int end = Math.Max(start, Math.Min(maxBin, kHi));
          double peak = 0.0;
          double sumSq = 0.0;
          int count = 0;
          for (int k = start; k <= end; k++) {
            double m = mag[k];
            if (m > peak) peak = m;
            sumSq += m * m;
            count++;
          }
          double rms = count > 0 ? Math.Sqrt(sumSq / count) : 0.0;
          val = 0.65 * peak + 0.35 * rms;
        }

        rawBands[b] = val * _bandWeight[b];
      }
    }

    private static double Clamp01(double v) {
      if (double.IsNaN(v) || double.IsInfinity(v) || v <= 0.0) return 0.0;
      if (v >= 1.0) return 1.0;
      return v;
    }

    private static double SoftCompress(double x) {
      if (x <= 0.0) return 0.0;
      // Smooth musical log compression: responsive in quiet regions, soft saturation near 1.0
      double compressed = Math.Log(1.0 + 4.5 * x) / Math.Log(5.5);
      return Clamp01(compressed);
    }

    private static double SummarizeRange(double[] bands, int start, int end) {
      double sum = 0.0;
      double peak = 0.0;
      int count = 0;
      for (int i = start; i <= end && i < bands.Length; i++) {
        double v = bands[i];
        sum += v;
        if (v > peak) peak = v;
        count++;
      }
      double mean = count > 0 ? (sum / count) : 0.0;
      return Clamp01(0.55 * mean + 0.45 * peak);
    }

    public string AnalyzeFrame(int sampleRate, long timestampMs, bool forceActiveOnSignal) {
      EnsureBandMap(sampleRate);

      double sumSq = 0.0;
      int idx = _ringPos;
      for (int i = 0; i < FFT_SIZE; i++) {
        float l = _ringL[idx];
        float r = _ringR[idx];
        idx = (idx + 1) & (FFT_SIZE - 1);
        sumSq += 0.5 * ((double)l * l + (double)r * r);
        double w = _window[i];
        _reL[i] = l * w;
        _imL[i] = 0.0;
        _reR[i] = r * w;
        _imR[i] = 0.0;
      }

      double rawRms = Math.Sqrt(sumSq / FFT_SIZE);
      bool audibleNow = rawRms >= NOISE_FLOOR_RMS;
      if (audibleNow) {
        _lastAudibleMs = timestampMs;
        _hasSeenAudible = true;
      }

      bool isActive = audibleNow || (_hasSeenAudible && !forceActiveOnSignal && (timestampMs - _lastAudibleMs) <= SILENCE_TIMEOUT_MS);
      if (forceActiveOnSignal) {
        isActive = audibleNow;
      }

      RunFft(_reL, _imL, _magL);
      RunFft(_reR, _imR, _magR);
      MapMagnitudeToBands(_magL, _rawBandsL);
      MapMagnitudeToBands(_magR, _rawBandsR);

      // Noise gate attenuation when below noise floor
      double gate = audibleNow ? 1.0 : 0.0;
      double framePeak = 0.0;
      double lowFluxEnergy = 0.0;
      double spectralFlux = 0.0;

      for (int b = 0; b < BAND_COUNT; b++) {
        double lVal = _rawBandsL[b] * gate;
        double rVal = _rawBandsR[b] * gate;
        double mVal = 0.5 * (lVal + rVal);
        if (lVal > framePeak) framePeak = lVal;
        if (rVal > framePeak) framePeak = rVal;

        if (b >= 1 && b <= 15) {
          lowFluxEnergy += mVal;
        }
        double diff = mVal - _prevRawMono[b];
        if (diff > 0.0) {
          spectralFlux += diff * (b <= 16 ? 1.4 : 0.5);
        }
        _prevRawMono[b] = mVal;
      }
      lowFluxEnergy /= 15.0;
      spectralFlux /= BAND_COUNT;

      // Linked-stereo Automatic Gain Control (AGC): fast attack, smooth slow release
      const double agcFloor = 0.025;
      if (audibleNow) {
        double level = Math.Max(framePeak, rawRms * 1.4);
        if (level > _agcPeak) {
          _agcPeak = _agcPeak * 0.72 + level * 0.28;
        } else {
          _agcPeak = Math.Max(agcFloor, _agcPeak * 0.992);
        }
      } else {
        _agcPeak = Math.Max(agcFloor, _agcPeak * 0.995);
      }

      double agcGain = Math.Min(12.0, 0.82 / Math.Max(agcFloor, _agcPeak));

      // Beat transient detection: fast attack on onset/kick spikes, smooth decay
      double beatSignal = lowFluxEnergy * agcGain + spectralFlux * agcGain * 1.6;
      if (audibleNow) {
        if (_avgBeatEnergy <= 0.0001) {
          _avgBeatEnergy = beatSignal;
        }
        double onset = Math.Max(0.0, (beatSignal - _avgBeatEnergy * 1.18) / Math.Max(0.08, _avgBeatEnergy + 0.12));
        double delta = Math.Max(0.0, beatSignal - _prevBeatEnergy);
        double impulse = Clamp01(onset * 0.85 + delta * 1.65);
        if (impulse > _beatEnv) {
          _beatEnv = _beatEnv * 0.22 + impulse * 0.78;
        } else {
          _beatEnv *= 0.80;
        }
        _avgBeatEnergy = _avgBeatEnergy * 0.90 + beatSignal * 0.10;
      } else {
        _beatEnv *= 0.72;
        _avgBeatEnergy *= 0.92;
      }
      _prevBeatEnergy = beatSignal;
      if (_beatEnv < 0.002) _beatEnv = 0.0;

      // Scale, soft-compress, and apply responsive temporal envelope per band
      for (int b = 0; b < BAND_COUNT; b++) {
        double normL = SoftCompress(_rawBandsL[b] * gate * agcGain);
        double normR = SoftCompress(_rawBandsR[b] * gate * agcGain);

        double sL = _smoothBandsL[b];
        double sR = _smoothBandsR[b];
        sL = normL > sL ? (sL * 0.30 + normL * 0.70) : (sL * 0.68 + normL * 0.32);
        sR = normR > sR ? (sR * 0.30 + normR * 0.70) : (sR * 0.68 + normR * 0.32);

        if (!isActive) {
          sL = 0.0;
          sR = 0.0;
        } else {
          if (sL < 0.001) sL = 0.0;
          if (sR < 0.001) sR = 0.0;
        }

        _smoothBandsL[b] = Clamp01(sL);
        _smoothBandsR[b] = Clamp01(sR);
        _outBands[b] = Clamp01(0.5 * (_smoothBandsL[b] + _smoothBandsR[b]));
        _outBands128[b] = _smoothBandsL[b];
        _outBands128[BAND_COUNT + b] = _smoothBandsR[b];
      }

      double targetRms = isActive ? SoftCompress(rawRms * agcGain * 1.35) : 0.0;
      _smoothRms = targetRms > _smoothRms ? (_smoothRms * 0.35 + targetRms * 0.65) : (_smoothRms * 0.72 + targetRms * 0.28);
      if (!isActive || _smoothRms < 0.001) _smoothRms = 0.0;

      double targetBass = isActive ? SummarizeRange(_outBands, 0, 17) : 0.0;
      double targetMid = isActive ? SummarizeRange(_outBands, 18, 43) : 0.0;
      double targetTreble = isActive ? SummarizeRange(_outBands, 44, 63) : 0.0;
      _smoothBass = isActive ? Clamp01(_smoothBass * 0.25 + targetBass * 0.75) : 0.0;
      _smoothMid = isActive ? Clamp01(_smoothMid * 0.25 + targetMid * 0.75) : 0.0;
      _smoothTreble = isActive ? Clamp01(_smoothTreble * 0.25 + targetTreble * 0.75) : 0.0;

      double outBeat = isActive ? Clamp01(_beatEnv) : 0.0;
      LastActive = isActive;

      return FormatJson(timestampMs, isActive, Clamp01(_smoothRms), _smoothBass, _smoothMid, _smoothTreble, outBeat);
    }

    private static void AppendNum(StringBuilder sb, double v) {
      if (v <= 0.0004) {
        sb.Append('0');
        return;
      }
      if (v >= 0.99995) {
        sb.Append('1');
        return;
      }
      sb.Append(Math.Round(v, 4).ToString("0.####", CultureInfo.InvariantCulture));
    }

    private string FormatJson(long ts, bool active, double rms, double bass, double mid, double treble, double beat) {
      _jsonBuf.Length = 0;
      _jsonBuf.Append("{\\"ts\\":");
      _jsonBuf.Append(ts.ToString(CultureInfo.InvariantCulture));
      _jsonBuf.Append(",\\"active\\":");
      _jsonBuf.Append(active ? "true" : "false");
      _jsonBuf.Append(",\\"rms\\":");
      AppendNum(_jsonBuf, rms);
      _jsonBuf.Append(",\\"bass\\":");
      AppendNum(_jsonBuf, bass);
      _jsonBuf.Append(",\\"mid\\":");
      AppendNum(_jsonBuf, mid);
      _jsonBuf.Append(",\\"treble\\":");
      AppendNum(_jsonBuf, treble);
      _jsonBuf.Append(",\\"beat\\":");
      AppendNum(_jsonBuf, beat);
      _jsonBuf.Append(",\\"bands\\":[");
      for (int i = 0; i < BAND_COUNT; i++) {
        if (i > 0) _jsonBuf.Append(',');
        AppendNum(_jsonBuf, _outBands[i]);
      }
      _jsonBuf.Append("],\\"bands128\\":[");
      for (int i = 0; i < BAND_COUNT * 2; i++) {
        if (i > 0) _jsonBuf.Append(',');
        AppendNum(_jsonBuf, _outBands128[i]);
      }
      _jsonBuf.Append("]}");
      return _jsonBuf.ToString();
    }
  }

  internal static class Program {
    private const int E_RENDER = 0;
    private const int E_CONSOLE = 0;
    private const int E_MULTIMEDIA = 1;
    private const uint CLSCTX_ALL = 0x17;
    private const int AUDCLNT_SHAREMODE_SHARED = 0;
    private const uint AUDCLNT_STREAMFLAGS_LOOPBACK = 0x00020000;
    private const uint AUDCLNT_BUFFERFLAGS_SILENT = 0x00000002;
    private const int AUDCLNT_S_BUFFER_EMPTY = 0x08890001;
    private const int AUDCLNT_E_DEVICE_INVALIDATED = unchecked((int)0x88890004);
    private const int AUDCLNT_E_RESOURCES_INVALIDATED = unchecked((int)0x88890026);
    private const int AUDCLNT_E_SERVICE_NOT_RUNNING = unchecked((int)0x88890010);

    private const ushort WAVE_FORMAT_PCM = 0x0001;
    private const ushort WAVE_FORMAT_IEEE_FLOAT = 0x0003;
    private const ushort WAVE_FORMAT_EXTENSIBLE = 0xFFFE;

    private static readonly Guid IID_IAudioClient = new Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2");
    private static readonly Guid IID_IAudioCaptureClient = new Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317");
    private static readonly Guid KSDATAFORMAT_SUBTYPE_PCM = new Guid("00000001-0000-0010-8000-00AA00389B71");
    private static readonly Guid KSDATAFORMAT_SUBTYPE_IEEE_FLOAT = new Guid("00000003-0000-0010-8000-00AA00389B71");

    private static volatile bool _stopRequested = false;

    private static long NowUnixMs() {
      return (long)(DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds;
    }

    private static bool HasFlag(string[] args, string flag) {
      if (args == null) return false;
      for (int i = 0; i < args.Length; i++) {
        if (string.Equals(args[i], flag, StringComparison.OrdinalIgnoreCase)) return true;
      }
      return false;
    }

    private static void StartStdinWatcher() {
      if (!Console.IsInputRedirected) return;
      Thread watcher = new Thread(delegate() {
        try {
          using (Stream stdin = Console.OpenStandardInput()) {
            byte[] buf = new byte[64];
            while (!_stopRequested) {
              int n = stdin.Read(buf, 0, buf.Length);
              if (n <= 0) {
                _stopRequested = true;
                break;
              }
            }
          }
        } catch {
          _stopRequested = true;
        }
      });
      watcher.IsBackground = true;
      watcher.Name = "StdinEofWatcher";
      watcher.Start();
    }

    private static void SafeReleaseCom(object obj) {
      if (obj == null) return;
      try {
        Marshal.ReleaseComObject(obj);
      } catch {
        // Ignore teardown race
      }
    }

    private static bool TryWriteLine(string line) {
      try {
        Console.Out.WriteLine(line);
        Console.Out.Flush();
        return true;
      } catch {
        _stopRequested = true;
        return false;
      }
    }

    private static void SleepInterruptible(int totalMs) {
      int remaining = totalMs;
      while (remaining > 0 && !_stopRequested) {
        int step = Math.Min(40, remaining);
        Thread.Sleep(step);
        remaining -= step;
      }
    }

    private static void DecodePacketToAnalyzer(
      byte[] raw,
      int numFrames,
      int channels,
      int bitsPerSample,
      int blockAlign,
      bool isFloat,
      SpectrumAnalyzer analyzer
    ) {
      int bytesPerSample = bitsPerSample / 8;
      if (bytesPerSample <= 0 || channels <= 0 || blockAlign <= 0) return;
      int maxFrames = Math.Min(numFrames, raw.Length / blockAlign);

      for (int f = 0; f < maxFrames; f++) {
        int frameBase = f * blockAlign;
        float left = 0.0f;
        float right = 0.0f;

        if (channels == 1) {
          float s = ReadSample(raw, frameBase, bitsPerSample, isFloat);
          left = s;
          right = s;
        } else if (channels == 2) {
          left = ReadSample(raw, frameBase, bitsPerSample, isFloat);
          right = ReadSample(raw, frameBase + bytesPerSample, bitsPerSample, isFloat);
        } else {
          // Multi-channel downmix (5.1 / 7.1 -> stereo preserving LFE & center energy)
          float fl = ReadSample(raw, frameBase, bitsPerSample, isFloat);
          float fr = ReadSample(raw, frameBase + bytesPerSample, bitsPerSample, isFloat);
          float accL = fl;
          float accR = fr;
          float weight = 1.0f;
          if (channels >= 3) {
            float fc = ReadSample(raw, frameBase + 2 * bytesPerSample, bitsPerSample, isFloat);
            accL += fc * 0.707f;
            accR += fc * 0.707f;
            weight += 0.35f;
          }
          if (channels >= 4) {
            float lfe = ReadSample(raw, frameBase + 3 * bytesPerSample, bitsPerSample, isFloat);
            accL += lfe * 0.5f;
            accR += lfe * 0.5f;
            weight += 0.2f;
          }
          for (int c = 4; c < channels; c++) {
            float s = ReadSample(raw, frameBase + c * bytesPerSample, bitsPerSample, isFloat);
            if ((c & 1) == 0) accL += s * 0.5f;
            else accR += s * 0.5f;
          }
          left = accL / weight;
          right = accR / weight;
        }

        analyzer.PushSample(left, right);
      }
    }

    private static float ReadSample(byte[] raw, int offset, int bitsPerSample, bool isFloat) {
      if (isFloat && bitsPerSample == 32) {
        return BitConverter.ToSingle(raw, offset);
      }
      if (!isFloat && bitsPerSample == 16) {
        short s = (short)(raw[offset] | (raw[offset + 1] << 8));
        return s / 32768.0f;
      }
      if (!isFloat && bitsPerSample == 24) {
        int val = raw[offset] | (raw[offset + 1] << 8) | (raw[offset + 2] << 16);
        if ((val & 0x800000) != 0) val |= unchecked((int)0xFF000000);
        return val / 8388608.0f;
      }
      if (!isFloat && bitsPerSample == 32) {
        int val = BitConverter.ToInt32(raw, offset);
        return val / 2147483648.0f;
      }
      if (!isFloat && bitsPerSample == 8) {
        return (raw[offset] - 128) / 128.0f;
      }
      return 0.0f;
    }

    private static bool ParseMixFormat(IntPtr formatPtr, out int sampleRate, out int channels, out int bitsPerSample, out int blockAlign, out bool isFloat) {
      sampleRate = 48000;
      channels = 2;
      bitsPerSample = 32;
      blockAlign = 8;
      isFloat = true;
      if (formatPtr == IntPtr.Zero) return false;

      WAVEFORMATEX wfx = (WAVEFORMATEX)Marshal.PtrToStructure(formatPtr, typeof(WAVEFORMATEX));
      sampleRate = (int)wfx.nSamplesPerSec;
      channels = (int)wfx.nChannels;
      bitsPerSample = (int)wfx.wBitsPerSample;
      blockAlign = (int)wfx.nBlockAlign;

      if (wfx.wFormatTag == WAVE_FORMAT_IEEE_FLOAT) {
        isFloat = true;
        return bitsPerSample == 32;
      }
      if (wfx.wFormatTag == WAVE_FORMAT_PCM) {
        isFloat = false;
        return bitsPerSample == 16 || bitsPerSample == 24 || bitsPerSample == 32 || bitsPerSample == 8;
      }
      if (wfx.wFormatTag == WAVE_FORMAT_EXTENSIBLE && wfx.cbSize >= 22) {
        WAVEFORMATEXTENSIBLE wfxe = (WAVEFORMATEXTENSIBLE)Marshal.PtrToStructure(formatPtr, typeof(WAVEFORMATEXTENSIBLE));
        if (wfxe.SubFormat == KSDATAFORMAT_SUBTYPE_IEEE_FLOAT) {
          isFloat = true;
          return bitsPerSample == 32;
        }
        if (wfxe.SubFormat == KSDATAFORMAT_SUBTYPE_PCM) {
          isFloat = false;
          return bitsPerSample == 16 || bitsPerSample == 24 || bitsPerSample == 32 || bitsPerSample == 8;
        }
      }
      return false;
    }

    private static string GetCurrentDefaultRenderDeviceId(IMMDeviceEnumerator enumerator) {
      IMMDevice dev = null;
      try {
        int hr = enumerator.GetDefaultAudioEndpoint(E_RENDER, E_MULTIMEDIA, out dev);
        if (hr != 0 || dev == null) {
          hr = enumerator.GetDefaultAudioEndpoint(E_RENDER, E_CONSOLE, out dev);
        }
        if (hr != 0 || dev == null) return "";
        string id;
        if (dev.GetId(out id) == 0 && id != null) return id;
        return "";
      } catch {
        return "";
      } finally {
        SafeReleaseCom(dev);
      }
    }

    private static int RunSelfTest() {
      const int sampleRate = 48000;
      const int frameSamples = SpectrumAnalyzer.FFT_SIZE;
      SpectrumAnalyzer analyzer = new SpectrumAnalyzer();
      long baseTs = NowUnixMs();
      double phase80 = 0.0;
      double phase440 = 0.0;
      double step80 = (2.0 * Math.PI * 80.0) / sampleRate;
      double step440 = (2.0 * Math.PI * 440.0) / sampleRate;

      // Frame 0: gentle baseline 80Hz + 440Hz
      // Frame 1: strong kick/beat transient at 80Hz + 440Hz (with stereo L/R offset)
      // Frame 2: sustained 80Hz + 440Hz follow-through
      double[] amp80L = new double[] { 0.12, 0.78, 0.56 };
      double[] amp80R = new double[] { 0.11, 0.68, 0.50 };
      double[] amp440L = new double[] { 0.09, 0.44, 0.52 };
      double[] amp440R = new double[] { 0.11, 0.54, 0.58 };

      for (int f = 0; f < 3; f++) {
        for (int i = 0; i < frameSamples; i++) {
          float l = (float)(amp80L[f] * Math.Sin(phase80) + amp440L[f] * Math.Sin(phase440));
          float r = (float)(amp80R[f] * Math.Sin(phase80) + amp440R[f] * Math.Sin(phase440));
          phase80 += step80;
          phase440 += step440;
          analyzer.PushSample(l, r);
        }
        string json = analyzer.AnalyzeFrame(sampleRate, baseTs + (f * 33), true);
        if (!TryWriteLine(json)) return 1;
      }

      return 0;
    }

    private static int RunWasapiLoopback() {
      StartStdinWatcher();
      Console.CancelKeyPress += delegate(object sender, ConsoleCancelEventArgs e) {
        e.Cancel = true;
        _stopRequested = true;
      };

      SpectrumAnalyzer analyzer = new SpectrumAnalyzer();
      byte[] packetBuf = new byte[65536];
      long lastEmitMs = 0;
      bool prevActive = false;
      bool emittedInitial = false;

      IMMDeviceEnumerator enumerator = null;
      try {
        enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumeratorComObject());
      } catch (Exception ex) {
        Console.Error.WriteLine("ERROR: Failed to create IMMDeviceEnumerator: " + ex.Message);
        return 2;
      }

      try {
        while (!_stopRequested) {
          IMMDevice device = null;
          IAudioClient audioClient = null;
          IAudioCaptureClient captureClient = null;
          bool started = false;

          try {
            int hr = enumerator.GetDefaultAudioEndpoint(E_RENDER, E_MULTIMEDIA, out device);
            if (hr != 0 || device == null) {
              hr = enumerator.GetDefaultAudioEndpoint(E_RENDER, E_CONSOLE, out device);
            }
            if (hr != 0 || device == null) {
              long nowMs = NowUnixMs();
              if (!emittedInitial || (nowMs - lastEmitMs) >= 1000) {
                analyzer.PushSilence(SpectrumAnalyzer.FFT_SIZE);
                string silentJson = analyzer.AnalyzeFrame(48000, nowMs, false);
                if (!TryWriteLine(silentJson)) break;
                lastEmitMs = nowMs;
                prevActive = false;
                emittedInitial = true;
              }
              SleepInterruptible(500);
              continue;
            }

            string activeDeviceId = "";
            device.GetId(out activeDeviceId);
            if (activeDeviceId == null) activeDeviceId = "";

            Guid iidClient = IID_IAudioClient;
            object clientObj;
            hr = device.Activate(ref iidClient, CLSCTX_ALL, IntPtr.Zero, out clientObj);
            if (hr != 0 || clientObj == null) {
              SleepInterruptible(400);
              continue;
            }
            audioClient = (IAudioClient)clientObj;

            IntPtr formatPtr = IntPtr.Zero;
            int sampleRate;
            int channels;
            int bitsPerSample;
            int blockAlign;
            bool isFloat;
            try {
              hr = audioClient.GetMixFormat(out formatPtr);
              if (hr != 0 || formatPtr == IntPtr.Zero) {
                SleepInterruptible(400);
                continue;
              }
              if (!ParseMixFormat(formatPtr, out sampleRate, out channels, out bitsPerSample, out blockAlign, out isFloat)) {
                Console.Error.WriteLine("WARN: Unsupported WASAPI mix format; retrying...");
                SleepInterruptible(500);
                continue;
              }
              // 200ms shared-mode loopback buffer (2,000,000 x 100ns units)
              hr = audioClient.Initialize(AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_LOOPBACK, 2000000L, 0L, formatPtr, IntPtr.Zero);
              if (hr != 0) {
                SleepInterruptible(400);
                continue;
              }
            } finally {
              if (formatPtr != IntPtr.Zero) {
                Marshal.FreeCoTaskMem(formatPtr);
              }
            }

            Guid iidCapture = IID_IAudioCaptureClient;
            object captureObj;
            hr = audioClient.GetService(ref iidCapture, out captureObj);
            if (hr != 0 || captureObj == null) {
              SleepInterruptible(400);
              continue;
            }
            captureClient = (IAudioCaptureClient)captureObj;

            hr = audioClient.Start();
            if (hr != 0) {
              SleepInterruptible(400);
              continue;
            }
            started = true;
            analyzer.ResetBuffers();

            const int tickMs = 31; // ~32.2 Hz real-time cadence
            int deviceCheckCounter = 0;
            Stopwatch pace = Stopwatch.StartNew();

            while (!_stopRequested) {
              long tickStart = pace.ElapsedMilliseconds;
              int totalDrainedFrames = 0;
              bool deviceInvalidated = false;

              while (!_stopRequested) {
                uint packetFrames = 0;
                hr = captureClient.GetNextPacketSize(out packetFrames);
                if (hr < 0) {
                  if (hr != AUDCLNT_E_DEVICE_INVALIDATED && hr != AUDCLNT_E_RESOURCES_INVALIDATED && hr != AUDCLNT_E_SERVICE_NOT_RUNNING) {
                    Console.Error.WriteLine(string.Format(CultureInfo.InvariantCulture, "WARN: WASAPI capture HRESULT 0x{0:X8}; re-initializing", hr));
                  }
                  deviceInvalidated = true;
                  break;
                }
                if (packetFrames == 0) break;

                IntPtr dataPtr = IntPtr.Zero;
                uint numFramesToRead = 0;
                uint flags = 0;
                ulong devPos = 0;
                ulong qpcPos = 0;
                hr = captureClient.GetBuffer(out dataPtr, out numFramesToRead, out flags, out devPos, out qpcPos);
                if (hr == AUDCLNT_S_BUFFER_EMPTY) {
                  break;
                }
                if (hr < 0) {
                  deviceInvalidated = true;
                  break;
                }

                try {
                  if (numFramesToRead > 0) {
                    totalDrainedFrames += (int)numFramesToRead;
                    if ((flags & AUDCLNT_BUFFERFLAGS_SILENT) != 0 || dataPtr == IntPtr.Zero) {
                      analyzer.PushSilence((int)numFramesToRead);
                    } else {
                      int byteLen = (int)numFramesToRead * blockAlign;
                      if (byteLen > 0) {
                        if (packetBuf.Length < byteLen) {
                          packetBuf = new byte[Math.Max(byteLen, packetBuf.Length * 2)];
                        }
                        Marshal.Copy(dataPtr, packetBuf, 0, byteLen);
                        DecodePacketToAnalyzer(packetBuf, (int)numFramesToRead, channels, bitsPerSample, blockAlign, isFloat, analyzer);
                      }
                    }
                  }
                } finally {
                  int relHr = captureClient.ReleaseBuffer(numFramesToRead);
                  if (relHr < 0) {
                    deviceInvalidated = true;
                  }
                }

                if (deviceInvalidated) break;
              }

              if (deviceInvalidated) break;

              // In shared-mode loopback, Windows yields 0 packets when no audio stream is playing.
              // Feed matching silence samples so spectrum decays smoothly and triggers silence heartbeat.
              if (totalDrainedFrames == 0) {
                int silentStep = Math.Max(128, (sampleRate * tickMs) / 1000);
                analyzer.PushSilence(silentStep);
              }

              long nowMs = NowUnixMs();
              string frameJson = analyzer.AnalyzeFrame(sampleRate, nowMs, false);
              bool isActive = analyzer.LastActive;
              bool shouldEmit = !emittedInitial || isActive || (prevActive && !isActive) || (nowMs - lastEmitMs) >= 1000;

              if (shouldEmit) {
                if (!TryWriteLine(frameJson)) break;
                lastEmitMs = nowMs;
                emittedInitial = true;
              }
              prevActive = isActive;

              // Poll for default render endpoint switch every ~1.5s
              deviceCheckCounter++;
              if (deviceCheckCounter >= 48) {
                deviceCheckCounter = 0;
                string currentId = GetCurrentDefaultRenderDeviceId(enumerator);
                if (!string.IsNullOrEmpty(currentId) && !string.Equals(currentId, activeDeviceId, StringComparison.OrdinalIgnoreCase)) {
                  break;
                }
              }

              int elapsed = (int)(pace.ElapsedMilliseconds - tickStart);
              int wait = tickMs - elapsed;
              if (wait > 1) {
                SleepInterruptible(wait);
              }
            }
          } catch (Exception ex) {
            Console.Error.WriteLine("WARN: WASAPI loop error: " + ex.Message);
            SleepInterruptible(400);
          } finally {
            if (started && audioClient != null) {
              try { audioClient.Stop(); } catch { }
            }
            SafeReleaseCom(captureClient);
            SafeReleaseCom(audioClient);
            SafeReleaseCom(device);
          }

          if (!_stopRequested) {
            SleepInterruptible(200);
          }
        }
      } finally {
        SafeReleaseCom(enumerator);
      }

      return 0;
    }

    [MTAThread]
    public static int Main(string[] args) {
      if (HasFlag(args, "--self-test")) {
        return RunSelfTest();
      }
      return RunWasapiLoopback();
    }
  }
}
`;

export const AUDIO_HELPER_SOURCE_HASH = crypto
  .createHash('sha256')
  .update(AUDIO_HELPER_CS_SOURCE)
  .digest('hex')
  .slice(0, 16);

function clamp(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function clamp01(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  if (num >= 1) return 1;
  return num;
}

function round4(value) {
  const v = clamp01(value);
  if (v < 0.0004) return 0;
  return Math.round(v * 10000) / 10000;
}

function resolveBinDir(binDir) {
  return path.resolve(binDir || path.join(os.tmpdir(), 'atelier-bin'));
}

function findCscPath(options = {}) {
  const platform = options.platform ?? process.platform;
  if (platform !== 'win32') return '';
  if (options.cscPath !== undefined) {
    return options.cscPath && fs.existsSync(options.cscPath) ? options.cscPath : '';
  }
  const winDir = options.winDir || process.env.WINDIR || 'C:\\Windows';
  const candidates = [
    path.join(winDir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    path.join(winDir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return '';
}

/**
 * Creates a clean zeroed audio frame matching the Wallpaper Engine 64-band + 128-band stereo spec.
 */
export function createEmptyAudioFrame(ts = Date.now()) {
  return {
    ts: Number.isFinite(Number(ts)) ? Math.round(Number(ts)) : Date.now(),
    active: false,
    rms: 0,
    bass: 0,
    mid: 0,
    treble: 0,
    beat: 0,
    bands: new Array(AUDIO_BAND_COUNT).fill(0),
    bands128: new Array(AUDIO_BANDS128_COUNT).fill(0),
  };
}

/**
 * Validates and normalizes an audio frame while applying user sensitivity & temporal smoothing.
 */
export function transformAudioFrame(rawFrame, options = {}) {
  const ts = Number.isFinite(Number(rawFrame?.ts)) ? Math.round(Number(rawFrame.ts)) : Date.now();
  const active = Boolean(rawFrame?.active);
  if (!active) {
    return createEmptyAudioFrame(ts);
  }
  const sensitivity = clamp(options.sensitivity, 0.2, 3.0, 1.2);
  const smoothing = clamp(options.smoothing, 0.0, 0.92, 0.35);
  const prev = options.prevFrame && typeof options.prevFrame === 'object' ? options.prevFrame : null;
  const hasPrev = Boolean(prev && Array.isArray(prev.bands) && prev.bands.length === AUDIO_BAND_COUNT);

  const scaleVal = (val) => clamp01((Number(val) || 0) * sensitivity);
  const smoothVal = (nextScaled, prevVal, fastAttack = false) => {
    if (!hasPrev || smoothing <= 0) return round4(nextScaled);
    const alpha = fastAttack && nextScaled > prevVal ? smoothing * 0.35 : smoothing;
    const blended = (Number(prevVal) || 0) * alpha + nextScaled * (1 - alpha);
    return round4(blended);
  };

  const rawBands = Array.isArray(rawFrame?.bands) ? rawFrame.bands : [];
  const rawBands128 = Array.isArray(rawFrame?.bands128) ? rawFrame.bands128 : [];
  const bands = new Array(AUDIO_BAND_COUNT);
  const bands128 = new Array(AUDIO_BANDS128_COUNT);

  for (let i = 0; i < AUDIO_BAND_COUNT; i++) {
    const scaled = scaleVal(rawBands[i]);
    bands[i] = smoothVal(scaled, prev?.bands?.[i] ?? 0, false);
  }

  const hasRaw128 = rawBands128.length >= AUDIO_BANDS128_COUNT;
  for (let i = 0; i < AUDIO_BANDS128_COUNT; i++) {
    const src = hasRaw128 ? rawBands128[i] : rawBands[i % AUDIO_BAND_COUNT];
    const scaled = scaleVal(src);
    bands128[i] = smoothVal(scaled, prev?.bands128?.[i] ?? 0, false);
  }

  const rms = smoothVal(scaleVal(rawFrame?.rms), prev?.rms ?? 0, false);
  const bass = smoothVal(scaleVal(rawFrame?.bass), prev?.bass ?? 0, false);
  const mid = smoothVal(scaleVal(rawFrame?.mid), prev?.mid ?? 0, false);
  const treble = smoothVal(scaleVal(rawFrame?.treble), prev?.treble ?? 0, false);
  const beat = smoothVal(scaleVal(rawFrame?.beat), prev?.beat ?? 0, true);

  return {
    ts,
    active: true,
    rms,
    bass,
    mid,
    treble,
    beat,
    bands,
    bands128,
  };
}

function isValidAudioFrameShape(frame) {
  if (!frame || typeof frame !== 'object') return false;
  if (!Number.isFinite(Number(frame.ts))) return false;
  if (typeof frame.active !== 'boolean') return false;
  for (const key of ['rms', 'bass', 'mid', 'treble', 'beat']) {
    const v = Number(frame[key]);
    if (!Number.isFinite(v) || v < 0 || v > 1) return false;
  }
  if (!Array.isArray(frame.bands) || frame.bands.length !== AUDIO_BAND_COUNT) return false;
  if (!Array.isArray(frame.bands128) || frame.bands128.length !== AUDIO_BANDS128_COUNT) return false;
  for (let i = 0; i < AUDIO_BAND_COUNT; i++) {
    const v = Number(frame.bands[i]);
    if (!Number.isFinite(v) || v < 0 || v > 1) return false;
  }
  for (let i = 0; i < AUDIO_BANDS128_COUNT; i++) {
    const v = Number(frame.bands128[i]);
    if (!Number.isFinite(v) || v < 0 || v > 1) return false;
  }
  return true;
}

/**
 * Checks whether native Windows WASAPI Loopback audio capture is supported on this host.
 */
export function detectAudioSyncCapability(binDir, options = {}) {
  const platform = options.platform ?? process.platform;
  const targetDir = resolveBinDir(binDir);
  const binaryPath = path.join(targetDir, AUDIO_HELPER_FILENAME);

  if (platform !== 'win32') {
    return {
      supported: false,
      cscPath: '',
      binaryPath,
      reason: `Windows WASAPI audio sync is not supported on platform "${platform}".`,
    };
  }

  const cscPath = findCscPath(options);
  if (!cscPath) {
    return {
      supported: false,
      cscPath: '',
      binaryPath,
      reason: 'Windows .NET Framework csc.exe compiler not found.',
    };
  }

  return {
    supported: true,
    cscPath,
    binaryPath,
    reason: 'ready',
  };
}

/**
 * Compiles (and SHA-256 caches) the native C# WASAPI Loopback + FFT helper binary via built-in csc.exe.
 */
export function compileAudioHelper(binDir, options = {}) {
  const capability = detectAudioSyncCapability(binDir, options);
  const targetDir = path.dirname(capability.binaryPath);
  const exePath = capability.binaryPath;
  const hashPath = path.join(targetDir, 'atelier-audio-tap.sha256');

  if (!capability.supported) {
    return {
      ok: false,
      binaryPath: exePath,
      cached: false,
      reason: capability.reason,
    };
  }

  try {
    fs.mkdirSync(targetDir, { recursive: true });
  } catch (err) {
    return {
      ok: false,
      binaryPath: exePath,
      cached: false,
      reason: `Failed to create bin directory: ${err.message}`,
    };
  }

  if (!options.force) {
    try {
      if (
        fs.existsSync(exePath) &&
        fs.statSync(exePath).size > 4096 &&
        fs.existsSync(hashPath) &&
        fs.readFileSync(hashPath, 'utf8').trim() === AUDIO_HELPER_SOURCE_HASH
      ) {
        return {
          ok: true,
          binaryPath: exePath,
          cached: true,
          reason: 'cached',
        };
      }
    } catch {
      // Recompile cleanly below
    }
  }

  const nonce = `${process.pid}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const csPath = path.join(targetDir, `atelier-audio-tap.${nonce}.cs`);
  const tmpExePath = path.join(targetDir, `atelier-audio-tap.${nonce}.exe`);

  try {
    fs.writeFileSync(csPath, AUDIO_HELPER_CS_SOURCE, 'utf8');
    execFileSync(
      capability.cscPath,
      ['/nologo', '/optimize+', '/target:exe', `/out:${tmpExePath}`, csPath],
      {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: options.timeoutMs || 25000,
        windowsHide: true,
      }
    );

    if (!fs.existsSync(tmpExePath) || fs.statSync(tmpExePath).size <= 4096) {
      return {
        ok: false,
        binaryPath: exePath,
        cached: false,
        reason: 'csc.exe did not produce a valid atelier-audio-tap.exe binary.',
      };
    }

    try {
      fs.renameSync(tmpExePath, exePath);
    } catch {
      fs.copyFileSync(tmpExePath, exePath);
      try {
        fs.rmSync(tmpExePath, { force: true });
      } catch {
        // Non-fatal
      }
    }

    fs.writeFileSync(hashPath, `${AUDIO_HELPER_SOURCE_HASH}\n`, 'utf8');
    return {
      ok: true,
      binaryPath: exePath,
      cached: false,
      reason: 'compiled',
    };
  } catch (err) {
    const stderr = String(err?.stderr || err?.stdout || '').trim();
    return {
      ok: false,
      binaryPath: exePath,
      cached: false,
      reason: stderr ? `Failed to compile audio helper: ${stderr}` : `Failed to compile audio helper: ${err.message}`,
    };
  } finally {
    try {
      if (fs.existsSync(csPath)) fs.rmSync(csPath, { force: true });
    } catch {
      // Non-fatal
    }
    try {
      if (fs.existsSync(tmpExePath)) fs.rmSync(tmpExePath, { force: true });
    } catch {
      // Non-fatal
    }
  }
}

/**
 * Compiles (if needed) and runs the C# helper with `--self-test` to verify the full FFT + band pipeline
 * using synthetic 80Hz + 440Hz beat buffers (requires no live audio hardware).
 */
export function runAudioHelperSelfTest(binDir, options = {}) {
  const compiled = compileAudioHelper(binDir, options);
  if (!compiled.ok) {
    return {
      ok: false,
      frames: [],
      sampleFrame: null,
      reason: compiled.reason,
    };
  }

  try {
    const stdout = execFileSync(compiled.binaryPath, ['--self-test'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: options.timeoutMs || 12000,
      windowsHide: true,
    });

    const lines = String(stdout || '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    const frames = [];
    for (const line of lines) {
      const parsed = JSON.parse(line);
      if (!isValidAudioFrameShape(parsed)) {
        return {
          ok: false,
          frames,
          sampleFrame: null,
          reason: 'Self-test emitted a frame that failed schema/range validation.',
        };
      }
      frames.push(parsed);
    }

    if (frames.length < 3) {
      return {
        ok: false,
        frames,
        sampleFrame: frames[frames.length - 1] || null,
        reason: `Expected 3 self-test frames, received ${frames.length}.`,
      };
    }

    // Select the peak beat frame as the representative sampleFrame
    let sampleFrame = frames[frames.length - 1];
    for (const frame of frames) {
      if (frame.beat > sampleFrame.beat) {
        sampleFrame = frame;
      }
    }

    return {
      ok: true,
      frames,
      sampleFrame,
      reason: 'ok',
    };
  } catch (err) {
    const detail = String(err?.stderr || err?.message || 'Unknown self-test failure').trim();
    return {
      ok: false,
      frames: [],
      sampleFrame: null,
      reason: `Audio helper self-test failed: ${detail}`,
    };
  }
}

/**
 * Consumer-refcounted real-time system audio loopback analyzer service.
 * Auto-starts the native WASAPI helper when the first consumer attaches (and enabled),
 * and cleanly stops after a short grace period once all consumers detach or when disabled.
 */
export class AudioSyncService extends EventEmitter {
  constructor(options = {}) {
    super();
    this._binDir = resolveBinDir(options.binDir);
    this._enabled = options.enabled !== undefined ? Boolean(options.enabled) : true;
    this._sensitivity = clamp(options.sensitivity, 0.2, 3.0, 1.2);
    this._smoothing = clamp(options.smoothing, 0.0, 0.92, 0.35);
    this._idleStopMs = Math.max(0, Math.min(60000, Math.round(Number(options.idleStopMs ?? 1500) || 0)));
    this._restartBackoffMs = Math.max(50, Math.round(Number(options.restartBackoffMs ?? 1000) || 1000));

    // Optional dependency overrides for unit testing
    this._detectCapabilityFn = options._detectCapability || ((dir) => detectAudioSyncCapability(dir, options));
    this._compileHelperFn = options._compileHelper || ((dir) => compileAudioHelper(dir, options));
    this._spawnFn = options._spawn || spawn;

    this._child = null;
    this._running = false;
    this._stopping = false;
    this._consumers = 0;
    this._idleTimer = null;
    this._restartTimer = null;
    this._restartAttempts = 0;
    this._stdoutBuffer = '';
    this._latestFrame = null;
    this._framesReceived = 0;
    this._lastFrameAt = 0;
    this._lastError = '';
  }

  _clearTimers() {
    if (this._idleTimer) {
      clearTimeout(this._idleTimer);
      this._idleTimer = null;
    }
    if (this._restartTimer) {
      clearTimeout(this._restartTimer);
      this._restartTimer = null;
    }
  }

  _emitStatus() {
    this.emit('status', this.getStatus());
  }

  _handleStdoutChunk(chunk) {
    this._stdoutBuffer += chunk.toString('utf8');
    let nlIndex = this._stdoutBuffer.indexOf('\n');
    while (nlIndex !== -1) {
      const line = this._stdoutBuffer.slice(0, nlIndex).trim();
      this._stdoutBuffer = this._stdoutBuffer.slice(nlIndex + 1);
      if (line.startsWith('{')) {
        try {
          const parsed = JSON.parse(line);
          if (isValidAudioFrameShape(parsed)) {
            const transformed = transformAudioFrame(parsed, {
              sensitivity: this._sensitivity,
              smoothing: this._smoothing,
              prevFrame: this._latestFrame,
            });
            this._latestFrame = transformed;
            this._framesReceived += 1;
            this._lastFrameAt = Date.now();
            this._restartAttempts = 0;
            this._lastError = '';
            this.emit('frame', transformed);
          }
        } catch {
          // Ignore malformed partial line safely
        }
      }
      nlIndex = this._stdoutBuffer.indexOf('\n');
    }
    // Bound buffer against runaway non-newline output
    if (this._stdoutBuffer.length > 65536) {
      this._stdoutBuffer = '';
    }
  }

  start() {
    if (!this._enabled) {
      return { ok: false, running: false, reason: 'disabled' };
    }
    if (this._running && this._child) {
      this._clearTimers();
      return { ok: true, running: true, reason: 'already-running' };
    }

    this._clearTimers();
    const compiled = this._compileHelperFn(this._binDir);
    if (!compiled || !compiled.ok) {
      this._lastError = compiled?.reason || 'Audio helper unavailable';
      this._running = false;
      this._emitStatus();
      return { ok: false, running: false, reason: this._lastError };
    }

    this._stopping = false;
    this._stdoutBuffer = '';

    let child;
    try {
      child = this._spawnFn(compiled.binaryPath, [], {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (err) {
      this._lastError = `Failed to spawn audio helper: ${err.message}`;
      this._running = false;
      this._emitStatus();
      return { ok: false, running: false, reason: this._lastError };
    }

    this._child = child;
    this._running = true;
    this._lastError = '';

    child.stdin?.on?.('error', () => {
      // Ignore EPIPE during teardown
    });

    child.stdout?.on?.('data', (chunk) => {
      if (this._child !== child) return;
      this._handleStdoutChunk(chunk);
    });

    child.stderr?.on?.('data', (chunk) => {
      if (this._child !== child) return;
      const msg = chunk.toString('utf8').trim();
      if (msg) {
        this._lastError = msg.split(/\r?\n/).pop() || msg;
      }
    });

    child.on?.('error', (err) => {
      if (this._child !== child) return;
      this._lastError = `Audio helper error: ${err.message}`;
      this._running = false;
      this._child = null;
      this._emitStatus();
    });

    child.on?.('exit', (code, signal) => {
      if (this._child !== child) return;
      const wasIntentional = this._stopping;
      this._child = null;
      this._running = false;
      this._stdoutBuffer = '';

      if (!wasIntentional && this._enabled && this._consumers > 0) {
        this._restartAttempts += 1;
        if (!this._lastError) {
          this._lastError = `Audio helper exited unexpectedly (code=${code ?? 'null'}, signal=${signal ?? 'none'}).`;
        }
        const delayMs = Math.min(10000, this._restartBackoffMs * Math.pow(2, Math.min(3, this._restartAttempts - 1)));
        this._restartTimer = setTimeout(() => {
          this._restartTimer = null;
          if (this._enabled && this._consumers > 0 && !this._running) {
            this.start();
          }
        }, delayMs);
        this._restartTimer.unref?.();
      }

      this._emitStatus();
    });

    this._emitStatus();
    return { ok: true, running: true, reason: 'started' };
  }

  stop() {
    this._clearTimers();
    this._stopping = true;
    const child = this._child;
    this._child = null;
    this._running = false;
    this._stdoutBuffer = '';
    this._restartAttempts = 0;

    if (child) {
      try {
        child.stdin?.end?.();
      } catch {
        // Ignore
      }
      try {
        child.kill?.();
      } catch {
        // Ignore
      }
    }

    if (this._latestFrame && this._latestFrame.active) {
      const zeroFrame = createEmptyAudioFrame(Date.now());
      this._latestFrame = zeroFrame;
      this.emit('frame', zeroFrame);
    }

    this._emitStatus();
    return { ok: true, running: false };
  }

  setConfig(config = {}) {
    if (!config || typeof config !== 'object') return this.getStatus();

    const prevEnabled = this._enabled;
    if (config.enabled !== undefined) {
      this._enabled = Boolean(config.enabled);
    }
    if (config.sensitivity !== undefined) {
      this._sensitivity = clamp(config.sensitivity, 0.2, 3.0, this._sensitivity);
    }
    if (config.smoothing !== undefined) {
      this._smoothing = clamp(config.smoothing, 0.0, 0.92, this._smoothing);
    }

    if (!this._enabled && (this._running || prevEnabled)) {
      this.stop();
    } else if (this._enabled && this._consumers > 0 && !this._running) {
      this.start();
    } else {
      this._emitStatus();
    }

    return this.getStatus();
  }

  addConsumer() {
    this._consumers += 1;
    if (this._idleTimer) {
      clearTimeout(this._idleTimer);
      this._idleTimer = null;
    }
    if (this._enabled && !this._running) {
      this.start();
    } else {
      this._emitStatus();
    }
    return this._consumers;
  }

  removeConsumer() {
    this._consumers = Math.max(0, this._consumers - 1);
    if (this._consumers === 0 && this._running) {
      if (this._idleTimer) clearTimeout(this._idleTimer);
      if (this._idleStopMs <= 0) {
        this.stop();
      } else {
        this._idleTimer = setTimeout(() => {
          this._idleTimer = null;
          if (this._consumers === 0 && this._running) {
            this.stop();
          }
        }, this._idleStopMs);
        this._idleTimer.unref?.();
        this._emitStatus();
      }
    } else {
      this._emitStatus();
    }
    return this._consumers;
  }

  getLatestFrame() {
    return this._latestFrame;
  }

  getStatus() {
    const capability = this._detectCapabilityFn(this._binDir);
    return {
      supported: Boolean(capability?.supported),
      enabled: this._enabled,
      running: this._running,
      active: Boolean(this._running && this._latestFrame?.active),
      consumers: this._consumers,
      sensitivity: this._sensitivity,
      smoothing: this._smoothing,
      idleStopMs: this._idleStopMs,
      framesReceived: this._framesReceived,
      lastFrameAt: this._lastFrameAt,
      lastError: this._lastError,
      binaryPath: capability?.binaryPath || path.join(this._binDir, AUDIO_HELPER_FILENAME),
      reason: this._lastError || capability?.reason || '',
    };
  }
}
