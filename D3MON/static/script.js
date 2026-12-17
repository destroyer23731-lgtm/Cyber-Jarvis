const challengeList = document.getElementById('challenge-list');
const workspace = document.getElementById('workspace');
const chatLog = document.getElementById('chat-log');
const chatInput = document.getElementById('chat-input');
const voiceStatus = document.getElementById('voice-status');
let activeChallenge = null;
let currentMode = 'cyber';
let recognition = null;
let chatHistory = { cyber: [], general: [] };
let chatQueue = [];
let chatProcessing = false;
const webLabWorkspace = document.getElementById('web-lab-workspace');
const webLabStatus = document.getElementById('web-lab-status');

const WEB_PRACTICE_LABS = [
    {
        id: 'xss',
        terms: ['xss', 'cross-site scripting', 'cross site scripting'],
        title: 'Reflected XSS (simulated)',
        brief: 'A fictional feedback page reflects visitor input into its response. Check whether your input looks like markup that an unsafe output point could interpret.',
        inputLabel: 'Input to the fictional feedback page',
        placeholder: 'Try a harmless markup-shaped string',
        hint: 'Think about how HTML tags or event-handler attributes differ from plain text. The simulator checks for patterns but never runs scripts.',
        test(input) {
            const markupPattern = /<\s*(?:script|img|svg)\b|on(?:error|load)\s*=/i;
            return markupPattern.test(input)
                ? { success: true, message: 'Simulated finding: markup-shaped input reached the fictional output point. No HTML or JavaScript was executed.' }
                : { success: false, message: 'That input stayed ordinary text in this simulation. Try a markup-shaped value; nothing you enter is rendered as HTML.' };
        }
    },
    {
        id: 'sqli',
        terms: ['sql injection', 'sqli'],
        title: 'SQL injection (simulated)',
        brief: 'A fictional sign-in form builds an unsafe query. Test whether a Boolean condition in the username field would change the simulated result.',
        inputLabel: 'Username field for the fictional sign-in form',
        placeholder: 'Enter a username or a test condition',
        hint: 'Consider whether the input can introduce an always-true comparison. This uses pattern matching only; there is no SQL engine or account.',
        test(input) {
            const booleanCondition = /(?:'|")\s*(?:or|and)\s+['"]?\s*\d+['"]?\s*=\s*['"]?\s*\d+['"]?/i;
            return booleanCondition.test(input)
                ? { success: true, message: 'Simulated finding: the fake sign-in accepted a Boolean condition. No SQL query ran and no account was accessed.' }
                : { success: false, message: 'The simulated sign-in treated that as a normal username. Try a Boolean-condition pattern; this lab has no database.' };
        }
    },
    {
        id: 'idor',
        terms: ['idor', 'access control', 'broken access control', 'authorization'],
        title: 'IDOR / access control (simulated)',
        brief: 'You are signed in as fictional user 1001. The profile viewer should only show your own record. Test the object ID in the local simulator.',
        inputLabel: 'Profile ID to request',
        placeholder: 'Try your profile ID or another numeric ID',
        hint: 'The simulated account has a neighboring profile ID. A secure app checks authorization for each requested record, not just whether you are signed in.',
        test(input) {
            const profileId = input.trim();
            if (profileId === '1002') {
                return { success: true, message: 'Simulated IDOR: the fake viewer returned profile 1002 without an ownership check. The displayed record is fictional; no request was sent.' };
            }
            if (profileId === '1001') {
                return { success: false, message: 'That is your own simulated profile, so no access-control boundary was crossed.' };
            }
            return { success: false, message: 'No matching profile exists in this tiny simulation. Try a numeric profile ID.' };
        }
    }
];

async function requestJson(url, options) {
    const response = await fetch(url, options);
    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    const body = await response.text();
    let data;
    try {
        data = body ? JSON.parse(body) : {};
    } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        const htmlResponse = contentType.includes('text/html')
            || /^\s*(?:<!doctype\s+html|<html\b)/i.test(body);
        if (htmlResponse && response.status >= 500) {
            throw new Error(`The hosted service returned an error page (HTTP ${response.status}). Wait a moment, reload, and try again.`);
        }
        if (htmlResponse || response.redirected) {
            throw new Error('The server returned a web page instead of app data. Refresh the page and sign in again if asked.');
        }
        throw new Error(`The server returned invalid data (HTTP ${response.status}). Please try again.`);
    }
    if (!response.ok) {
        const message = data && typeof data.error === 'string'
            ? data.error
            : `The request could not be completed (HTTP ${response.status}).`;
        throw new Error(message);
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
        throw new Error('The server returned an unexpected response. Please refresh the app and try again.');
    }
    return data;
}

function createTextElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    element.textContent = text;
    return element;
}

function formatFileSize(size) {
    if (size < 1024) return `${size} B`;
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
    return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function appendAttachment(role, attachment) {
    const message = document.createElement('div');
    message.className = `chat-message ${role}-message`;
    message.append(createTextElement('span', 'message-label', role === 'user' ? 'YOU' : 'JARVIS'));

    const link = document.createElement('a');
    link.href = attachment.url;
    link.download = attachment.name;
    link.textContent = `${attachment.name} · ${formatFileSize(attachment.size)}`;

    const wrapper = document.createElement('div');
    wrapper.className = 'chat-attachment';
    wrapper.append(link);
    message.append(wrapper);

    if (attachment.mime_type?.startsWith('image/')) {
        const preview = document.createElement('img');
        preview.className = 'attachment-preview';
        preview.src = attachment.url;
        preview.alt = attachment.name;
        message.append(preview);
    } else if (attachment.mime_type?.startsWith('video/')) {
        const preview = document.createElement('video');
        preview.className = 'attachment-preview';
        preview.src = attachment.url;
        preview.controls = true;
        message.append(preview);
    } else if (attachment.mime_type?.startsWith('audio/')) {
        const preview = document.createElement('audio');
        preview.controls = true;
        preview.src = attachment.url;
        message.append(preview);
    }

    chatLog.append(message);
    chatLog.scrollTop = chatLog.scrollHeight;
}

function appendMessage(role, text, detail = '') {
    const message = document.createElement('div');
    message.className = `chat-message ${role}-message`;
    message.append(
        createTextElement(
            'span',
            'message-label',
            role === 'user' ? 'YOU' : detail ? `JARVIS · ${detail}` : 'JARVIS'
        ),
        createTextElement('p', '', text)
    );
    chatLog.append(message);
    chatLog.scrollTop = chatLog.scrollHeight;
}

function speechVoiceScore(voice) {
    const language = voice.lang.toLowerCase();
    const englishScore = language.startsWith('en-gb') ? 3 : language.startsWith('en') ? 2 : 0;
    const naturalScore = /\b(natural|neural|enhanced|premium)\b/i.test(voice.name) ? 2 : 0;
    return englishScore + naturalScore + Number(voice.default) * 0.1;
}

function preferredSpeechVoice(voices) {
    const googleUkMale = voices.find((voice) =>
        voice.name.toLowerCase() === 'google uk english male'
        && voice.lang.toLowerCase().startsWith('en-gb')
    );
    if (googleUkMale) return googleUkMale;

    return [...voices].sort((left, right) =>
        speechVoiceScore(right) - speechVoiceScore(left)
        || left.name.localeCompare(right.name)
    )[0];
}

function speechText(text) {
    return text
        .replace(/```[\s\S]*?```/g, ' Code sample omitted from speech. ')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .replace(/https?:\/\/\S+/g, 'link')
        .replace(/^\s{0,3}#{1,6}\s*/gm, '')
        .replace(/^\s*[-*]\s+/gm, '')
        .replace(/[*_~]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

function speak(text, preview = false) {
    if ((!preview && !document.getElementById('speak-replies').checked) || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(speechText(text));
    const voices = window.speechSynthesis.getVoices();
    const selectedVoice = document.getElementById('speech-voice').value;
    const voice = selectedVoice === 'auto'
        ? preferredSpeechVoice(voices)
        : voices.find((item) => item.voiceURI === selectedVoice);
    if (voice) utterance.voice = voice;
    utterance.lang = voice?.lang || 'en-GB';
    utterance.rate = Number(document.getElementById('speech-rate').value);
    utterance.pitch = Number(document.getElementById('speech-pitch').value);
    window.speechSynthesis.speak(utterance);
}

function updateSpeechControlLabels() {
    document.getElementById('speech-rate-value').textContent =
        `${Number(document.getElementById('speech-rate').value).toFixed(2)}×`;
    document.getElementById('speech-pitch-value').textContent =
        Number(document.getElementById('speech-pitch').value).toFixed(2);
}

function loadSpeechVoices() {
    if (!('speechSynthesis' in window)) return;
    const selector = document.getElementById('speech-voice');
    const selected = selector.value;
    const voices = window.speechSynthesis.getVoices()
        .sort((left, right) => speechVoiceScore(right) - speechVoiceScore(left)
            || left.name.localeCompare(right.name));
    selector.replaceChildren(new Option('Google UK English Male (if available)', 'auto'));
    for (const voice of voices) {
        selector.add(new Option(`${voice.name} (${voice.lang})`, voice.voiceURI));
    }
    if ([...selector.options].some((option) => option.value === selected)) {
        selector.value = selected;
    }
}

if ('speechSynthesis' in window) {
    loadSpeechVoices();
    window.speechSynthesis.addEventListener('voiceschanged', loadSpeechVoices);
    document.getElementById('preview-voice').addEventListener('click', () => {
        speak("Jarvis here. I'll keep things clear, calm, and easy to follow.", true);
    });
} else {
    document.querySelectorAll('#preview-voice, #speech-rate, #speech-pitch')
        .forEach((control) => { control.disabled = true; });
}

document.getElementById('speech-rate').addEventListener('input', updateSpeechControlLabels);
document.getElementById('speech-pitch').addEventListener('input', updateSpeechControlLabels);
updateSpeechControlLabels();

function recentChatHistory(mode) {
    const history = [];
    let historyChars = 0;
    for (const item of [...chatHistory[mode]].reverse()) {
        if (history.length >= 10 || historyChars + item.content.length > 16000) break;
        history.unshift(item);
        historyChars += item.content.length;
    }
    return history;
}

function parseModeCommand(text, activeMode) {
    const match = text.match(/^(cyber|general)(?=$|[\s:])/i);
    if (!match) return { mode: activeMode, query: text };
    const mode = match[1].toLowerCase();
    const query = text.slice(match[0].length).replace(/^\s*:\s*/, '').trim();
    return { mode, query };
}

function updateChatMode(mode) {
    currentMode = mode;
    document.getElementById('mode-label').textContent = `${mode.toUpperCase()} MODE`;
    document.getElementById('cyber-labs').hidden = mode !== 'cyber';
    chatInput.placeholder = mode === 'cyber'
        ? 'Ask about cybersecurity, or type “general” to switch…'
        : 'Ask anything, or type “cyber” to switch…';
}

async function processChatQueue() {
    if (chatProcessing) return;
    chatProcessing = true;
    const sendButton = document.querySelector('#chat-form .send-button');
    const chatStatus = document.getElementById('chat-status');
    sendButton.textContent = 'Queue';

    while (chatQueue.length > 0) {
        const { query, mode } = chatQueue.shift();
        chatStatus.textContent = chatQueue.length
            ? `I'm working on it; ${chatQueue.length} message(s) queued.`
            : 'Jarvis is thinking…';

        try {
            const { message, model } = await requestJson('/api/query', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    query,
                    mode,
                    history: recentChatHistory(mode)
                })
            });
            const modelLabel = model ? model.split('/').pop() : '';
            appendMessage('assistant', message, modelLabel);
            chatHistory[mode].push(
                { role: 'user', content: query },
                { role: 'assistant', content: message }
            );
            chatHistory[mode] = chatHistory[mode].slice(-10);
            speak(message);
        } catch (error) {
            appendMessage('assistant', error.message);
        }
    }

    chatProcessing = false;
    chatStatus.textContent = '';
    sendButton.textContent = 'Send';
    chatInput.focus();
}

function sendChatMessage() {
    const typed = chatInput.value.trim();
    if (!typed) return;
    const { mode, query } = parseModeCommand(typed, currentMode);
    if (mode !== currentMode) updateChatMode(mode);
    if (!query) {
        chatInput.value = '';
        document.getElementById('chat-status').textContent = `Switched to ${mode} mode.`;
        return;
    }
    appendMessage('user', query);
    chatInput.value = '';
    chatQueue.push({ query, mode: currentMode });
    void processChatQueue();
}

document.getElementById('chat-form').addEventListener('submit', (event) => {
    event.preventDefault();
    sendChatMessage();
});

async function loadAttachments() {
    try {
        const { attachments } = await requestJson('/api/attachments');
        for (const attachment of attachments.reverse()) {
            appendAttachment('user', attachment);
        }
    } catch (error) {
        document.getElementById('upload-status').textContent = error.message;
    }
}

document.getElementById('chat-file').addEventListener('change', async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;

    const status = document.getElementById('upload-status');
    status.textContent = `Uploading ${file.name}…`;
    const formData = new FormData();
    formData.append('file', file);

    try {
        const { attachment } = await requestJson('/api/attachments', {
            method: 'POST',
            body: formData
        });
        appendAttachment('user', attachment);
        status.textContent = 'File saved to this workspace.';
    } catch (error) {
        status.textContent = error.message;
    } finally {
        event.target.value = '';
    }
});

document.querySelectorAll('.tab-button').forEach((tab) => {
    tab.addEventListener('click', () => {
        const isChatMode = tab.id === 'assistant-tab';
        document.querySelectorAll('.tab-button').forEach((item) => {
            const selected = item === tab;
            item.setAttribute('aria-selected', String(selected));
            item.classList.toggle('active', selected);
        });
        document.getElementById('assistant-view').hidden = !isChatMode;
        document.getElementById('art-view').hidden = tab.id !== 'art-tab';
        document.getElementById('bounty-view').hidden = tab.id !== 'bounty-tab';
    });
});

document.querySelectorAll('.tab-button').forEach((tab) => {
    tab.addEventListener('keydown', (event) => {
        if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
        event.preventDefault();
        const tabs = Array.from(document.querySelectorAll('.tab-button'));
        const nextOffset = event.key === 'ArrowRight' ? 1 : -1;
        const nextTab = tabs[(tabs.indexOf(tab) + nextOffset + tabs.length) % tabs.length];
        nextTab.focus();
        nextTab.click();
    });
});

const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const micButton = document.getElementById('mic-button');
if (SpeechRecognition) {
    recognition = new SpeechRecognition();
    recognition.lang = 'en-GB';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognition.onstart = () => {
        micButton.classList.add('listening');
        voiceStatus.textContent = 'Listening… speak now.';
    };
    recognition.onend = () => {
        micButton.classList.remove('listening');
        if (voiceStatus.textContent === 'Listening… speak now.') {
            voiceStatus.textContent = 'Voice input ready.';
        }
    };
    recognition.onerror = (event) => {
        voiceStatus.textContent = event.error === 'not-allowed'
            ? 'Microphone access was blocked. Allow it in your browser settings, or use keyboard dictation.'
            : `Voice input unavailable (${event.error}). You can still type or use keyboard dictation.`;
    };
    recognition.onresult = (event) => {
        chatInput.value = event.results[0][0].transcript;
        sendChatMessage();
    };
    micButton.addEventListener('click', () => {
        try {
            if (micButton.classList.contains('listening')) recognition.stop();
            else recognition.start();
        } catch (error) {
            voiceStatus.textContent = `Could not start microphone input: ${error.message}`;
        }
    });
} else {
    micButton.addEventListener('click', () => {
        voiceStatus.textContent = 'This browser does not support microphone input. On mobile, use the dictation microphone on your keyboard.';
        chatInput.focus();
    });
    voiceStatus.textContent = 'Use your mobile keyboard’s dictation microphone to speak, or type your message.';
}

async function loadChallenges() {
    try {
        const { challenges } = await requestJson('/api/challenges');
        document.getElementById('lab-count').textContent =
            `${challenges.length} guided · ${WEB_PRACTICE_LABS.length} web sims`;
        challengeList.replaceChildren();
        for (const challenge of challenges) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'challenge-button';
            button.dataset.challengeId = challenge.id;
            button.append(
                createTextElement('strong', '', challenge.title),
                createTextElement('span', '', `${challenge.track} · ${challenge.level}`)
            );
            button.addEventListener('click', () => openChallenge(challenge.id));
            challengeList.append(button);
        }
    } catch (error) {
        challengeList.replaceChildren(createTextElement('p', 'muted', error.message));
    }
}

function startWebLab(event) {
    event.preventDefault();
    const topic = document.getElementById('web-lab-type').value.trim().toLowerCase();
    const lab = WEB_PRACTICE_LABS.find((item) =>
        item.terms.some((term) => topic.includes(term))
    );
    if (!lab) {
        webLabStatus.textContent = 'Choose XSS, SQL injection, or IDOR/access control from the suggestions.';
        webLabStatus.className = 'feedback error';
        return;
    }

    webLabStatus.textContent = '';
    webLabStatus.className = 'feedback';
    const panel = document.createElement('article');
    panel.className = 'web-lab-card';
    panel.append(
        createTextElement('span', 'track', 'SIMULATED · BROWSER ONLY'),
        createTextElement('h4', 'challenge-title', lab.title),
        createTextElement('p', 'challenge-brief', lab.brief)
    );

    const form = document.createElement('form');
    form.className = 'web-lab-test-form';
    const label = document.createElement('label');
    label.textContent = lab.inputLabel;
    const input = document.createElement('input');
    input.type = 'text';
    input.name = 'lab-input';
    input.maxLength = 1000;
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.placeholder = lab.placeholder;
    input.required = true;
    label.append(input);
    const submit = document.createElement('button');
    submit.type = 'submit';
    submit.className = 'send-button';
    submit.textContent = 'Test input';
    form.append(label, submit);

    const result = createTextElement('p', 'feedback', '');
    result.setAttribute('role', 'status');
    form.addEventListener('submit', (submitEvent) => {
        submitEvent.preventDefault();
        const outcome = lab.test(input.value);
        result.textContent = outcome.message;
        result.className = `feedback ${outcome.success ? 'success' : 'error'}`;
    });

    const hint = document.createElement('button');
    hint.type = 'button';
    hint.className = 'hint-button';
    hint.textContent = 'Show hint';
    hint.addEventListener('click', () => {
        result.textContent = `Hint: ${lab.hint}`;
        result.className = 'feedback';
    });
    panel.append(form, hint, result);
    webLabWorkspace.replaceChildren(panel);
    input.focus();
}

const webLabForm = document.getElementById('web-lab-form');
webLabForm.addEventListener('submit', startWebLab);
document.querySelectorAll('[data-web-lab-topic]').forEach((button) => {
    button.addEventListener('click', () => {
        document.getElementById('web-lab-type').value = button.dataset.webLabTopic;
        webLabForm.requestSubmit();
    });
});

async function openChallenge(id) {
    try {
        const { challenge } = await requestJson(`/api/challenges/${encodeURIComponent(id)}`);
        activeChallenge = challenge.id;
        document.querySelectorAll('.challenge-button').forEach((button) => {
            button.setAttribute('aria-current', String(button.dataset.challengeId === id));
        });

        const container = document.createElement('div');
        container.append(
            createTextElement('span', 'track', challenge.track),
            createTextElement('h3', 'challenge-title', challenge.title),
            createTextElement('p', 'challenge-brief', challenge.brief),
            createTextElement('p', 'evidence-label', 'Lab evidence'),
            createTextElement('pre', 'evidence', challenge.evidence)
        );
        const form = document.createElement('form');
        form.className = 'challenge-form';
        const input = document.createElement('input');
        input.name = 'answer';
        input.maxLength = 100;
        input.autocomplete = 'off';
        input.placeholder = challenge.answer_placeholder;
        input.setAttribute('aria-label', 'Your answer');
        input.required = true;
        const submit = document.createElement('button');
        submit.type = 'submit';
        submit.className = 'send-button';
        submit.textContent = 'Check answer';
        form.append(input, submit);
        form.addEventListener('submit', submitAnswer);

        const hintButton = document.createElement('button');
        hintButton.type = 'button';
        hintButton.className = 'hint-button';
        hintButton.textContent = 'Show hint';
        hintButton.addEventListener('click', showHint);
        const feedback = createTextElement('p', 'feedback', '');
        feedback.id = 'challenge-feedback';
        container.append(form, hintButton, feedback);
        workspace.replaceChildren(container);
    } catch (error) {
        workspace.replaceChildren(createTextElement('p', 'feedback error', error.message));
    }
}

async function submitAnswer(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const feedback = document.getElementById('challenge-feedback');
    const button = form.querySelector('button');
    button.disabled = true;
    try {
        const { correct, message } = await requestJson('/api/challenge/answer', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ challenge_id: activeChallenge, answer: form.elements.answer.value })
        });
        feedback.textContent = message;
        feedback.className = `feedback ${correct ? 'success' : 'error'}`;
    } catch (error) {
        feedback.textContent = error.message;
        feedback.className = 'feedback error';
    } finally {
        button.disabled = false;
    }
}

async function showHint() {
    const feedback = document.getElementById('challenge-feedback');
    try {
        const { hint } = await requestJson(`/api/challenges/${encodeURIComponent(activeChallenge)}/hint`);
        feedback.textContent = `Hint: ${hint}`;
        feedback.className = 'feedback';
    } catch (error) {
        feedback.textContent = error.message;
        feedback.className = 'feedback error';
    }
}

function seededRandom(seedText) {
    let seed = 0;
    for (const character of seedText) seed = (seed * 31 + character.charCodeAt(0)) >>> 0;
    return () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 4294967296;
    };
}

function createMiniArt(prompt) {
    const canvas = document.getElementById('art-canvas');
    const context = canvas.getContext('2d');
    const random = seededRandom(prompt.toLowerCase());
    const colors = ['#6ee7b7', '#8ab4ff', '#f8bd7f', '#d2a8ff', '#ff8b94'];
    const accent = colors[Math.floor(random() * colors.length)];
    context.clearRect(0, 0, canvas.width, canvas.height);
    const background = context.createLinearGradient(0, 0, 256, 256);
    background.addColorStop(0, '#142438');
    background.addColorStop(1, '#251c3b');
    context.fillStyle = background;
    context.fillRect(0, 0, 256, 256);

    for (let index = 0; index < 38; index += 1) {
        context.fillStyle = `rgba(255,255,255,${0.2 + random() * 0.65})`;
        context.beginPath();
        context.arc(random() * 256, random() * 256, 0.7 + random() * 1.5, 0, Math.PI * 2);
        context.fill();
    }

    const subject = prompt.toLowerCase();
    context.lineWidth = 5;
    context.lineJoin = 'round';
    context.strokeStyle = '#d9e7ff';
    context.fillStyle = accent;

    if (subject.includes('cat')) {
        context.beginPath();
        context.moveTo(72, 92); context.lineTo(68, 47); context.lineTo(111, 73);
        context.lineTo(145, 73); context.lineTo(188, 47); context.lineTo(184, 92);
        context.quadraticCurveTo(203, 169, 128, 180);
        context.quadraticCurveTo(53, 169, 72, 92);
        context.fill(); context.stroke();
        context.fillStyle = '#10151d';
        for (const x of [104, 151]) {
            context.beginPath(); context.arc(x, 115, 5, 0, Math.PI * 2); context.fill();
        }
        context.beginPath(); context.arc(128, 137, 5, 0, Math.PI * 2); context.fill();
        context.beginPath(); context.moveTo(110, 150); context.lineTo(92, 146);
        context.moveTo(146, 150); context.lineTo(164, 146); context.stroke();
    } else if (subject.includes('shield') || subject.includes('cyber')) {
        context.beginPath();
        context.moveTo(128, 45); context.lineTo(190, 69); context.lineTo(181, 139);
        context.quadraticCurveTo(164, 181, 128, 205);
        context.quadraticCurveTo(92, 181, 75, 139); context.lineTo(66, 69); context.closePath();
        context.fill(); context.stroke();
        context.strokeStyle = '#10151d'; context.lineWidth = 8;
        context.beginPath(); context.moveTo(101, 125); context.lineTo(119, 144);
        context.lineTo(158, 99); context.stroke();
    } else if (subject.includes('sun')) {
        context.strokeStyle = accent; context.lineWidth = 8;
        for (let index = 0; index < 12; index += 1) {
            const angle = index * Math.PI / 6;
            context.beginPath();
            context.moveTo(128 + Math.cos(angle) * 64, 128 + Math.sin(angle) * 64);
            context.lineTo(128 + Math.cos(angle) * 91, 128 + Math.sin(angle) * 91);
            context.stroke();
        }
        context.beginPath(); context.arc(128, 128, 55, 0, Math.PI * 2);
        context.fillStyle = accent; context.fill();
    } else {
        context.fillStyle = accent;
        context.beginPath(); context.rect(82, 77, 92, 104); context.fill(); context.stroke();
        context.fillStyle = '#10151d';
        context.beginPath(); context.arc(108, 116, 7, 0, Math.PI * 2);
        context.arc(148, 116, 7, 0, Math.PI * 2); context.fill();
        context.strokeStyle = '#10151d'; context.lineWidth = 4;
        context.beginPath(); context.moveTo(108, 146); context.lineTo(148, 146); context.stroke();
        context.strokeStyle = '#d9e7ff'; context.lineWidth = 5;
        context.beginPath(); context.moveTo(128, 77); context.lineTo(128, 53); context.stroke();
        context.fillStyle = '#ff8b94'; context.beginPath(); context.arc(128, 49, 7, 0, Math.PI * 2); context.fill();
        context.fillStyle = accent;
        context.fillRect(94, 182, 18, 19); context.fillRect(144, 182, 18, 19);
    }
    document.getElementById('download-art').disabled = false;
}

document.getElementById('art-form').addEventListener('submit', (event) => {
    event.preventDefault();
    createMiniArt(event.currentTarget.elements[0].value.trim());
});

document.getElementById('download-art').addEventListener('click', () => {
    const canvas = document.getElementById('art-canvas');
    canvas.toBlob((blob) => {
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'cyber-jarvis-mini-art.png';
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
});

let scopeConfirmed = false;
let reviewLeads = [];
const scopeCheckboxes = [
    document.getElementById('scope-rules'),
    document.getElementById('scope-asset'),
    document.getElementById('scope-methods')
];
const scopeStatus = document.getElementById('scope-status');
const inspectButton = document.getElementById('inspect-code');
const sourceCode = document.getElementById('source-code');

scopeCheckboxes.forEach((checkbox) => {
    checkbox.addEventListener('change', () => {
        scopeConfirmed = false;
        inspectButton.disabled = true;
        scopeStatus.textContent = 'Scope changed. Confirm all three checks again.';
        scopeStatus.className = 'scope-status';
    });
});

document.getElementById('confirm-scope').addEventListener('click', () => {
    scopeConfirmed = scopeCheckboxes.every((checkbox) => checkbox.checked);
    inspectButton.disabled = !scopeConfirmed;
    scopeStatus.textContent = scopeConfirmed
        ? 'Scope confirmed for this browser session. Continue with local review.'
        : 'Please confirm all three scope checks first.';
    scopeStatus.className = `scope-status ${scopeConfirmed ? 'success' : 'error'}`;
});

document.getElementById('source-file').addEventListener('change', async (event) => {
    const file = event.currentTarget.files[0];
    if (!file) return;
    if (file.size > 100 * 1024) {
        scopeStatus.textContent = 'Choose a source file smaller than 100 KB.';
        event.currentTarget.value = '';
        return;
    }
    try {
        sourceCode.value = await file.text();
        document.getElementById('source-size').textContent = `${sourceCode.value.length.toLocaleString()} characters · stays in this browser`;
    } catch (error) {
        scopeStatus.textContent = `Could not read the selected file: ${error.message}`;
    }
});

const reviewRules = [
    {
        pattern: /\beval\s*\(|\bnew\s+Function\s*\(/i,
        title: 'Dynamic code execution',
        guidance: 'Trace whether untrusted input can reach this call; prefer fixed, safe operations.'
    },
    {
        pattern: /\.innerHTML\s*(?:\+=|=)|document\.write\s*\(/i,
        title: 'HTML-writing sink',
        guidance: 'Check the value source and context-specific encoding; prefer textContent for plain text.'
    },
    {
        pattern: /\b(?:exec|execSync|spawn|system|popen)\s*\(/i,
        title: 'Process execution',
        guidance: 'Review how arguments are constructed and whether shell parsing is enabled; use safe argument APIs.'
    },
    {
        pattern: /\b(?:query|execute)\s*\(\s*(?:f["']|["'][^"']*["']\s*\+|`[^`]*\$\{)/i,
        title: 'Possibly interpolated database query',
        guidance: 'Verify parameterized query usage and trace untrusted values; this pattern alone is not proof.'
    },
    {
        pattern: /\b(?:api[_-]?key|secret|password|token)\s*[:=]\s*(['"])[^'"]{8,}\1/i,
        title: 'Secret-like value in source',
        guidance: 'Verify this is not a real credential. Remove it from source and rotate it if it was exposed.'
    }
];

function findReviewLeads(source) {
    const leads = [];
    source.split(/\r?\n/).forEach((line, index) => {
        for (const rule of reviewRules) {
            if (rule.pattern.test(line)) {
                leads.push({ line: index + 1, title: rule.title, guidance: rule.guidance });
            }
        }
    });
    return leads;
}

function renderReviewLeads() {
    const results = document.getElementById('review-results');
    results.replaceChildren();
    if (!reviewLeads.length) {
        results.append(createTextElement('p', 'muted', 'No matching review patterns found. This does not establish that the code is secure.'));
        return;
    }
    results.append(
        createTextElement('p', 'review-summary', `${reviewLeads.length} review lead${reviewLeads.length === 1 ? '' : 's'} found. Verify each manually; matches can be false positives.`)
    );
    const list = document.createElement('ol');
    for (const lead of reviewLeads.slice(0, 100)) {
        const item = document.createElement('li');
        item.append(
            createTextElement('strong', '', `Line ${lead.line}: ${lead.title}`),
            createTextElement('span', '', lead.guidance)
        );
        list.append(item);
    }
    results.append(list);
}

inspectButton.addEventListener('click', () => {
    if (!scopeConfirmed) {
        scopeStatus.textContent = 'Confirm program scope before reviewing source.';
        return;
    }
    const source = sourceCode.value;
    if (!source.trim()) {
        document.getElementById('review-results').replaceChildren(
            createTextElement('p', 'feedback error', 'Paste source code or choose a source file first.')
        );
        return;
    }
    if (source.length > 100000) {
        document.getElementById('review-results').replaceChildren(
            createTextElement('p', 'feedback error', 'Keep the excerpt at or below 100 KB.')
        );
        return;
    }
    reviewLeads = findReviewLeads(source);
    document.getElementById('source-size').textContent = `${source.length.toLocaleString()} characters · reviewed locally`;
    renderReviewLeads();
});

document.getElementById('export-report').addEventListener('click', () => {
    const reportStatus = document.getElementById('report-status');
    if (!scopeConfirmed) {
        reportStatus.textContent = 'Confirm the program scope before exporting a report.';
        return;
    }
    const values = {
        program: document.getElementById('report-program').value.trim(),
        asset: document.getElementById('report-asset').value.trim(),
        evidence: document.getElementById('report-evidence').value.trim(),
        impact: document.getElementById('report-impact').value.trim(),
        fix: document.getElementById('report-fix').value.trim()
    };
    if (Object.values(values).some((value) => !value)) {
        reportStatus.textContent = 'Complete each report field before downloading the draft.';
        return;
    }

    const leads = reviewLeads.length
        ? reviewLeads.map((lead) => `- Line ${lead.line}: ${lead.title} (review lead; validate manually)`).join('\n')
        : '- No matching local source-review patterns were found.';
    const report = [
        '# Security finding draft',
        '',
        `**Program/project:** ${values.program}`,
        `**In-scope asset:** ${values.asset}`,
        '',
        '## Summary and evidence',
        values.evidence,
        '',
        '## Security impact',
        values.impact,
        '',
        '## Suggested remediation',
        values.fix,
        '',
        '## Local source-review leads',
        leads,
        '',
        '> Draft only. Verify authorization, scope, reproducibility, impact, and program reporting rules. Remove secrets and personal data before submitting.'
    ].join('\n');
    const blob = new Blob([report], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const slug = values.program.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'program';
    link.href = url;
    link.download = `${slug}-finding-draft.md`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    reportStatus.textContent = 'Report draft downloaded to your device. Check it for secrets and personal data before sharing.';
});

loadChallenges();
loadAttachments();
