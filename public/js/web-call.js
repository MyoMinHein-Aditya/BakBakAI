(function () {
  'use strict';

  var TARGET_RATE = 16000;
  var activeController = null;

  function downsampleToPcm16Base64(float32Input, inputRate, targetRate) {
    var ratio = inputRate / targetRate;
    var outLength = Math.max(1, Math.floor(float32Input.length / ratio));
    var pcm = new Int16Array(outLength);
    for (var i = 0; i < outLength; i += 1) {
      var idx = Math.min(float32Input.length - 1, Math.floor(i * ratio));
      var sample = Math.max(-1, Math.min(1, float32Input[idx]));
      pcm[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
    }
    var bytes = new Uint8Array(pcm.buffer);
    var bin = '';
    for (var j = 0; j < bytes.length; j += 1) {
      bin += String.fromCharCode(bytes[j]);
    }
    return window.btoa(bin);
  }

  function decodePcm16Base64ToFloat32(base64) {
    var bin = window.atob(base64);
    var len = bin.length;
    var bytes = new Uint8Array(len);
    for (var i = 0; i < len; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    var int16 = new Int16Array(bytes.buffer);
    var float32 = new Float32Array(int16.length);
    for (var j = 0; j < int16.length; j += 1) {
      float32[j] = int16[j] / 32768;
    }
    return float32;
  }

  function classifyMicError(err) {
    var name = (err && err.name) || '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      return 'Microphone permission denied. Please allow microphone access to start a Web Call.';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return 'No microphone found. Connect a microphone and try again.';
    }
    if (name === 'NotReadableError' || name === 'TrackStartError') {
      return 'Microphone is already in use by another application.';
    }
    return (err && err.message) || 'Unable to access microphone.';
  }

  async function startSession(opts) {
    if (activeController) {
      throw new Error('A Web Call session is already active. End the current call first.');
    }
    if (
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia ||
      !(window.AudioContext || window.webkitAudioContext)
    ) {
      throw new Error('Your browser does not support Web Audio / microphone streaming.');
    }

    var onStatus = (opts && opts.onStatus) || function () {};
    var onTranscript = (opts && opts.onTranscript) || function () {};
    var onState = (opts && opts.onState) || function () {};
    var onDiagnostics = (opts && opts.onDiagnostics) || function () {};
    var onAudioLevel = (opts && opts.onAudioLevel) || function () {};
    var onError = (opts && opts.onError) || function () {};
    var onEnded = (opts && opts.onEnded) || function () {};

    onStatus('Requesting microphone permission…');
    var micStream;
    try {
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (micErr) {
      throw new Error(classifyMicError(micErr));
    }

    var AudioCtx = window.AudioContext || window.webkitAudioContext;
    var audioCtx = new AudioCtx();
    if (audioCtx.state === 'suspended') {
      await audioCtx.resume().catch(function () {});
    }

    var muted = false;
    var speakerMuted = false;
    var ended = false;
    var hasAgentSpoken = false;
    var nextPlayTime = audioCtx.currentTime;
    var activeSources = [];
    var ws = null;
    var processor = null;
    var sourceNode = null;
    var micAnalyser = null;
    var agentAnalyser = null;
    var outputGain = null;
    var meterRafId = null;

    if (typeof audioCtx.createGain === 'function') {
      outputGain = audioCtx.createGain();
      outputGain.gain.value = 1;
      outputGain.connect(audioCtx.destination);
    }
    if (typeof audioCtx.createAnalyser === 'function') {
      micAnalyser = audioCtx.createAnalyser();
      micAnalyser.fftSize = 64;
      micAnalyser.smoothingTimeConstant = 0.65;

      agentAnalyser = audioCtx.createAnalyser();
      agentAnalyser.fftSize = 64;
      agentAnalyser.smoothingTimeConstant = 0.65;
      if (outputGain) {
        agentAnalyser.connect(outputGain);
      } else {
        agentAnalyser.connect(audioCtx.destination);
      }
    }

    var micFreqBuf = micAnalyser ? new Uint8Array(micAnalyser.frequencyBinCount) : null;
    var agentFreqBuf = agentAnalyser ? new Uint8Array(agentAnalyser.frequencyBinCount) : null;

    function computeBarsFromFreq(analyser, buf, barCount) {
      if (!analyser || !buf) return { level: 0, bars: new Array(barCount).fill(0) };
      analyser.getByteFrequencyData(buf);
      var bars = [];
      var sum = 0;
      var step = Math.max(1, Math.floor(buf.length / barCount));
      for (var i = 0; i < barCount; i += 1) {
        var val = buf[Math.min(buf.length - 1, i * step)] / 255;
        bars.push(val);
        sum += val;
      }
      return { level: Math.min(1, (sum / barCount) * 1.6), bars: bars };
    }

    function startMeterLoop() {
      if (meterRafId || typeof window.requestAnimationFrame !== 'function') return;
      var tick = function () {
        if (ended) return;
        var agentSpeaking = activeSources.length > 0;
        var agentData = agentSpeaking
          ? computeBarsFromFreq(agentAnalyser, agentFreqBuf, 16)
          : { level: 0, bars: new Array(16).fill(0) };
        var guestData = !muted && !agentSpeaking
          ? computeBarsFromFreq(micAnalyser, micFreqBuf, 16)
          : { level: 0, bars: new Array(16).fill(0) };

        var source = 'idle';
        var level = 0;
        var bars = agentData.bars;
        if (agentSpeaking && agentData.level > 0.02) {
          source = 'agent';
          level = agentData.level;
          bars = agentData.bars;
        } else if (!muted && guestData.level > 0.03) {
          source = 'guest';
          level = guestData.level;
          bars = guestData.bars;
        } else if (agentSpeaking) {
          source = 'agent';
          level = agentData.level;
          bars = agentData.bars;
        }

        onAudioLevel({
          source: source,
          level: level,
          guestLevel: guestData.level,
          agentLevel: agentData.level,
          bars: bars,
        });
        meterRafId = window.requestAnimationFrame(tick);
      };
      meterRafId = window.requestAnimationFrame(tick);
    }

    function stopMeterLoop() {
      if (meterRafId && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(meterRafId);
      }
      meterRafId = null;
      onAudioLevel({
        source: 'idle',
        level: 0,
        guestLevel: 0,
        agentLevel: 0,
        bars: new Array(16).fill(0),
      });
    }

    function clearPlayback() {
      var hadActive = activeSources.length > 0;
      activeSources.forEach(function (src) {
        try { src.stop(); } catch (e) { /* ignore */ }
      });
      activeSources = [];
      nextPlayTime = audioCtx.currentTime;
      if (hadActive && ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: 'playback_ack', event: 'cancelled', timestampMs: Date.now() }));
        } catch (e) { /* ignore */ }
      }
    }

    function playPcm16(base64, sampleRate) {
      try {
        var wasIdle = activeSources.length === 0;
        var samples = decodePcm16Base64ToFloat32(base64);
        var buf = audioCtx.createBuffer(1, samples.length, sampleRate || TARGET_RATE);
        buf.getChannelData(0).set(samples);
        var node = audioCtx.createBufferSource();
        node.buffer = buf;
        if (agentAnalyser) {
          node.connect(agentAnalyser);
        } else if (outputGain) {
          node.connect(outputGain);
        } else {
          node.connect(audioCtx.destination);
        }
        var startAt = Math.max(audioCtx.currentTime, nextPlayTime);
        node.start(startAt);
        nextPlayTime = startAt + buf.duration;
        activeSources.push(node);
        hasAgentSpoken = true;
        if (wasIdle && ws && ws.readyState === WebSocket.OPEN) {
          try {
            ws.send(JSON.stringify({ type: 'playback_ack', event: 'started', timestampMs: Date.now() }));
          } catch (e) { /* ignore */ }
        }
        node.onended = function () {
          activeSources = activeSources.filter(function (s) { return s !== node; });
          if (activeSources.length === 0) {
            if (!ended) {
              onStatus(muted ? 'Muted' : (hasAgentSpoken ? 'Listening' : 'Waiting for you'));
            }
            if (ws && ws.readyState === WebSocket.OPEN) {
              try {
                ws.send(JSON.stringify({ type: 'playback_ack', event: 'completed', timestampMs: Date.now() }));
              } catch (e) { /* ignore */ }
            }
          }
        };
      } catch (playErr) {
        onError('Browser audio playback failed: ' + ((playErr && playErr.message) || 'unknown'));
      }
    }

    function cleanup(reason) {
      if (ended) return;
      ended = true;
      activeController = null;
      stopMeterLoop();
      clearPlayback();
      if (processor) {
        try { processor.disconnect(); } catch (e) { /* ignore */ }
        processor = null;
      }
      if (micAnalyser) {
        try { micAnalyser.disconnect(); } catch (e) { /* ignore */ }
        micAnalyser = null;
      }
      if (agentAnalyser) {
        try { agentAnalyser.disconnect(); } catch (e) { /* ignore */ }
        agentAnalyser = null;
      }
      if (outputGain) {
        try { outputGain.disconnect(); } catch (e) { /* ignore */ }
        outputGain = null;
      }
      if (sourceNode) {
        try { sourceNode.disconnect(); } catch (e) { /* ignore */ }
        sourceNode = null;
      }
      if (micStream) {
        micStream.getTracks().forEach(function (t) { t.stop(); });
        micStream = null;
      }
      if (audioCtx && audioCtx.state !== 'closed') {
        audioCtx.close().catch(function () {});
      }
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        try {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'stop' }));
          }
          ws.close();
        } catch (e) { /* ignore */ }
      }
      onEnded(reason || 'ENDED');
    }

    onStatus('Initializing secure Web Call session…');
    var initRes;
    try {
      var res = await fetch('/api/v1/web-calls/session', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId: opts.eventId,
          guestId: opts.guestId || null,
        }),
      });
      var json = await res.json().catch(function () { return null; });
      if (!res.ok || !json || json.ok === false) {
        var msg = (json && json.error && json.error.message) || ('HTTP ' + res.status);
        throw new Error(msg);
      }
      initRes = json.data;
    } catch (apiErr) {
      cleanup('INIT_FAILED');
      throw apiErr;
    }

    onDiagnostics({
      sessionId: initRes.sessionId,
      transportType: initRes.transportType,
      executionMode: initRes.executionMode,
      billingCoverage: initRes.billingCoverage,
      diagnostics: initRes.diagnostics,
    });

    onStatus('Connecting to Voice Bridge…');
    ws = new WebSocket(initRes.wsUrl);

    ws.onopen = function () {
      if (ended) return;
      onStatus('Waiting for you');
      ws.send(JSON.stringify({ type: 'start', sampleRate: TARGET_RATE }));

      sourceNode = audioCtx.createMediaStreamSource(micStream);
      if (micAnalyser) {
        sourceNode.connect(micAnalyser);
      }
      processor = audioCtx.createScriptProcessor(4096, 1, 1);
      processor.onaudioprocess = function (ev) {
        if (ended || muted || !ws || ws.readyState !== WebSocket.OPEN) return;
        var inputData = ev.inputBuffer.getChannelData(0);
        var b64 = downsampleToPcm16Base64(inputData, audioCtx.sampleRate, TARGET_RATE);
        ws.send(JSON.stringify({ type: 'audio', pcm16Base64: b64 }));
      };
      sourceNode.connect(processor);
      processor.connect(audioCtx.destination);
      startMeterLoop();
    };

    ws.onmessage = function (ev) {
      try {
        var msg = JSON.parse(ev.data);
        if (msg.type === 'audio' && msg.pcm16Base64) {
          onStatus('Agent Speaking');
          playPcm16(msg.pcm16Base64, msg.sampleRate || TARGET_RATE);
        } else if (msg.type === 'clear') {
          clearPlayback();
          onStatus(muted ? 'Muted' : (hasAgentSpoken ? 'Listening' : 'Waiting for you'));
        } else if (msg.type === 'transcript') {
          if (msg.role === 'user') {
            hasAgentSpoken = true;
          }
          onTranscript({ role: msg.role, text: msg.text });
        } else if (msg.type === 'state') {
          if (msg.twoStagePhase === 'WAITING_FOR_GREETING' && !hasAgentSpoken) {
            onStatus(muted ? 'Muted' : 'Waiting for you');
          }
          onState(msg);
        } else if (msg.type === 'diagnostics') {
          onDiagnostics(msg);
        } else if (msg.type === 'error') {
          onError(msg.message || 'Voice Bridge error');
        } else if (msg.type === 'ended') {
          cleanup(msg.reason || 'CALL_ENDED');
        }
      } catch (e) { /* ignore */ }
    };

    ws.onerror = function () {
      onError('WebSocket connection failed. Ensure Voice Bridge is running (npm run voice-bridge).');
      cleanup('WS_ERROR');
    };

    ws.onclose = function () {
      cleanup('WS_CLOSED');
    };

    activeController = {
      sessionId: initRes.sessionId,
      setMuted: function (nextMuted) {
        muted = Boolean(nextMuted);
        if (activeSources.length === 0) {
          onStatus(muted ? 'Muted' : (hasAgentSpoken ? 'Listening' : 'Waiting for you'));
        }
        return muted;
      },
      isMuted: function () { return muted; },
      setSpeakerMuted: function (nextSpeakerMuted) {
        if (!outputGain) return false;
        speakerMuted = Boolean(nextSpeakerMuted);
        outputGain.gain.setValueAtTime(speakerMuted ? 0 : 1, audioCtx.currentTime);
        return speakerMuted;
      },
      isSpeakerMuted: function () { return speakerMuted; },
      supportsSpeakerToggle: function () { return Boolean(outputGain); },
      end: function () { cleanup('USER_ENDED'); },
    };

    return activeController;
  }

  window.BakbakWebCall = {
    startSession: startSession,
    isActive: function () { return Boolean(activeController); },
    endActive: function () { if (activeController) activeController.end(); },
  };
})();
