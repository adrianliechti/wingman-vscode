import type {
	ActiveTurn,
	ChatInputQuestion,
	ChatInputRequest,
	Message,
	ResponsePart,
	ToolCallPendingConfirmationState,
	ToolCallState,
	ToolResultContent,
	Turn,
} from '@microsoft/agent-host-protocol';
import {
	memo,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
	useSyncExternalStore,
	type FormEvent,
	type KeyboardEvent,
	type ReactNode,
} from 'react';

import { attachmentHref } from './attachments';
import { display, settings, type Chat, type View } from './chat';
import { Picker } from './Dropdown';
import { AttachmentChips, draftChips, useFileAttachments, type FileHost } from './FileAttachments';
import {
	ArrowDownIcon,
	AttachIcon,
	CheckIcon,
	ChevronIcon,
	CrossIcon,
	ErrorIcon,
	FileIcon,
	QuestionIcon,
	SendIcon,
	ShieldIcon,
	SparkleIcon,
	Spinner,
	StopIcon,
} from './icons';
import { Link, LinkContext, Markdown } from './Markdown';

/** What the editor does for the panel. */
export type Host = FileHost & {
	startHost(): void;
	openFile(uri: string, line?: number): void;
	openLink(url: string): void;
	setTitle(title: string, session?: { uri: string, title: string }): void;
};

export function App({ chat, host, focus, icon }: { chat: Chat, host: Host, focus: number, icon?: string }) {
	const view = useSyncExternalStore(chat.subscribe, chat.getView);
	const scroller = useRef<HTMLDivElement>(null);
	// Follow new output only while the user is reading the end of the transcript.
	const pinned = useRef(true);
	const [atEnd, setAtEnd] = useState(true);
	const follow = () => {
		const element = scroller.current;
		if (element) {
			pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < 48;
			setAtEnd(pinned.current);
		}
	};
	const toEnd = () => {
		pinned.current = true;
		scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: document.body.classList.contains('vscode-reduce-motion') ? 'auto' : 'smooth' });
	};
	useLayoutEffect(() => {
		const element = scroller.current;
		if (element && pinned.current) {
			element.scrollTop = element.scrollHeight;
		}
		// A shorter transcript, such as another session's, may end where the user is.
		follow();
	}, [view.chat, view.session, view.opening]);

	const sessionUri = view.sessionUri;
	const title = view.session?.title || view.chat?.title || '';
	useEffect(() => host.setTitle(title, sessionUri ? { uri: sessionUri, title } : undefined), [host, title, sessionUri]);

	const directory = view.directory;
	const open = useCallback((href: string) => {
		if (/^https?:\/\//i.test(href)) {
			host.openLink(href);
			return;
		}
		// Anything else is a file: a URI, or a path in the folder, with an optional line.
		const [, path, suffix] = /^(.*?)(?::(\d+)(?::\d+)?)?$/.exec(href) ?? [];
		try {
			const url = new URL(path ?? href, directory ? directory.replace(/\/?$/, '/') : undefined);
			const line = suffix ?? /^#L(\d+)/.exec(url.hash)?.[1];
			url.hash = '';
			if (url.protocol === 'file:') {
				host.openFile(url.href, line ? Number(line) : undefined);
			}
		} catch {
			// not a location
		}
	}, [host, directory]);

	return (
		<LinkContext value={open}>
			<div className="app">
				<div className="transcript-frame">
					<div className="transcript" ref={scroller} onScroll={follow}>
						{view.chat ? <Transcript view={view} chat={chat} /> : <Welcome view={view} host={host} chat={chat} icon={icon} />}
					</div>
					{view.chat && !atEnd && (
						<button type="button" className="scroll-down" title="Scroll to Latest" aria-label="Scroll to Latest" onClick={toEnd}><ArrowDownIcon /></button>
					)}
				</div>
				<Composer key={view.composerKey} view={view} chat={chat} host={host} focus={focus} onSend={() => { pinned.current = true; }} />
			</div>
		</LinkContext>
	);
}

function Welcome({ view, host, chat, icon }: { view: View, host: Host, chat: Chat, icon?: string }) {
	let message: ReactNode;
	if (view.notice) {
		message = <p>{view.notice}</p>;
	} else if (!view.connected) {
		message = <HostOffline canStart={view.canStartHost} host={host} chat={chat} />;
	} else if (!view.agent) {
		message = <p>This agent host does not offer the Wingman agent.</p>;
	} else if (view.opening) {
		message = <p className="welcome-status"><Spinner /> Opening session…</p>;
	} else {
		message = <>
			<p>Ask about this project, or describe a change to make.</p>
			<ul className="welcome-tips">
				<li><kbd>@</kbd> Attach a file or the current selection</li>
				<li><kbd>Enter</kbd> Send · <kbd>Shift</kbd>+<kbd>Enter</kbd> New line</li>
			</ul>
		</>;
	}
	return (
		<div className="welcome">
			{icon && <img className="welcome-icon" src={icon} width={64} height={64} alt="" />}
			<h1>Wingman</h1>
			{message}
		</div>
	);
}

/** The host is not reachable: centered in an empty panel, or as a banner above the message box of an open chat. */
function HostOffline({ canStart, host, chat, banner }: { canStart: boolean, host: Host, chat: Chat, banner?: boolean }) {
	const start = canStart && <button type="button" className="button" onClick={() => { host.startHost(); chat.reconnect(); }}>Start Agent Host</button>;
	const hint = canStart ? 'If it does not start, see Output → Wingman AI.' : <>Run <code>wingman host</code> in a terminal.</>;
	if (banner) {
		return (
			<div className="banner delayed" role="status">
				<Spinner decorative />
				<div className="banner-text">
					<span>Waiting for the Wingman agent host.</span>
					<span className="hint">{hint}</span>
					{start}
				</div>
			</div>
		);
	}
	return (
		<div className="delayed" role="status">
			<p>Waiting for the Wingman agent host on this machine.</p>
			{start}
			<p className="hint">{hint}</p>
		</div>
	);
}

function Transcript({ view, chat }: { view: View, chat: Chat }) {
	const state = view.chat!;
	const active = state.activeTurn;
	// A question raised while no turn runs belongs to the session only.
	const asked = new Set<string>();
	for (const part of active?.responseParts ?? []) {
		if (part.kind === 'inputRequest') {
			asked.add(part.request.id);
		}
	}
	const questions = (view.session?.inputNeeded ?? []).flatMap(need =>
		need.kind === 'chatInput' && need.chat === state.resource && !asked.has(need.request.id) ? [need.request] : []);
	const waiting = questions.length > 0 || (active?.responseParts ?? []).some(part =>
		part.kind === 'toolCall' ? part.toolCall.status === 'pending-confirmation' : part.kind === 'inputRequest' && !part.response);
	// A tool call that still runs, or reasoning still written, shows its own progress.
	const last = active?.responseParts.at(-1);
	const busy = last?.kind === 'toolCall' && last.toolCall.status !== 'completed' && last.toolCall.status !== 'cancelled'
		|| last?.kind === 'reasoning' && !!last.content.trim();
	return (
		<>
			{state.turns.map(turn => <TurnView key={turn.id} turn={turn} chat={chat} />)}
			{active && <TurnView key={active.id} turn={active} chat={chat} />}
			{questions.map(request => <Question key={request.id} request={request} chat={chat} />)}
			{active && !waiting && !busy && <p className="working"><Spinner /> <span className="shimmer">{state.activity || 'Working…'}</span></p>}
			{(state.queuedMessages ?? []).map(queued => (
				<UserMessage key={queued.id} message={queued.message} queued />
			))}
		</>
	);
}

function UserMessage({ message, queued }: { message: Message, queued?: boolean }) {
	const bubble = (
		<div className={queued ? 'user queued' : 'user'}>
			{message.text}
			<AttachmentChips items={(message.attachments ?? []).map(attachment => ({
				label: attachment.label,
				href: attachmentHref(attachment),
			}))} />
		</div>
	);
	return queued ? <div className="queued-message">{bubble}<span className="queued-label">Queued · sent when this turn ends</span></div> : bubble;
}

// The reducers keep finished turns and untouched parts identical, so only
// what a token changed renders again.
const TurnView = memo(function TurnView({ turn, chat }: { turn: Turn | ActiveTurn, chat: Chat }) {
	const state = 'state' in turn ? turn.state : undefined;
	// Only the last part of a running turn is still being written.
	const live = state === undefined ? turn.responseParts.length - 1 : -1;
	return (
		<section className="turn">
			{/* Turns the host starts itself, such as a background task's result, have no user message. */}
			{turn.message.origin.kind === 'user' && <UserMessage message={turn.message} />}
			{turn.responseParts.map((part, index) => <PartView key={partKey(part, index)} part={part} chat={chat} live={index === live} />)}
			{state === 'cancelled' && <p className="note">Stopped</p>}
			{state === 'error' && !turn.responseParts.some(part => part.kind === 'error') && <ErrorMessage>The turn failed.</ErrorMessage>}
		</section>
	);
});

function ErrorMessage({ children, onDismiss }: { children: ReactNode, onDismiss?: () => void }) {
	return (
		<div className="error" role="alert">
			<ErrorIcon />
			<span className="error-text">{children}</span>
			{onDismiss && <button type="button" className="icon-button" title="Dismiss" aria-label="Dismiss" onClick={onDismiss}><CrossIcon /></button>}
		</div>
	);
}

/** A row of the turn's activity, such as reasoning or a tool call, that folds its details away. */
function Fold({ icon, label, className, failed, children }: { icon: ReactNode, label: ReactNode, className: string, failed?: boolean, children: ReactNode }) {
	return (
		<details className={`fold ${className}`} data-failed={failed || undefined}>
			<summary>
				<span className="fold-icon">{icon}</span>
				<span className="fold-label">{label}</span>
				<ChevronIcon className="fold-chevron" />
			</summary>
			<div className="fold-body">{children}</div>
		</details>
	);
}

function seconds(milliseconds: number): string {
	const total = Math.max(1, Math.round(milliseconds / 1000));
	return total < 60 ? `${total}s` : `${Math.floor(total / 60)}m ${total % 60}s`;
}

function partKey(part: ResponsePart, index: number): string {
	return part.kind === 'markdown' || part.kind === 'reasoning' ? part.id : part.kind === 'toolCall' ? part.toolCall.toolCallId : String(index);
}

const PartView = memo(function PartView({ part, chat, live }: { part: ResponsePart, chat: Chat, live: boolean }) {
	switch (part.kind) {
		case 'markdown':
			return <Markdown text={part.content} />;
		case 'reasoning':
			return part.content.trim() ? (
				<Fold
					className="reasoning"
					icon={<SparkleIcon />}
					label={live ? <span className="shimmer">Thinking…</span> : part.duration ? `Thought for ${seconds(part.duration)}` : 'Thought'}
				>
					<Markdown text={part.content} />
				</Fold>
			) : null;
		case 'toolCall':
			return <ToolCall tool={part.toolCall} chat={chat} />;
		case 'systemNotification':
			return <div className="note"><Markdown text={display(part.content)} /></div>;
		case 'inputRequest':
			return part.response
				? <p className="note">{part.response === 'accept' ? 'Answered' : 'Skipped'}{part.request.message ? `: ${part.request.message}` : ''}</p>
				: <Question request={part.request} chat={chat} />;
		case 'error':
			return <ErrorMessage>{part.error.message}</ErrorMessage>;
		default:
			return null;
	}
});

/** JSON arguments read better indented; anything else is shown as sent. */
function pretty(input: string): string {
	try {
		return JSON.stringify(JSON.parse(input), undefined, 2);
	} catch {
		return input;
	}
}

function ToolCall({ tool, chat }: { tool: ToolCallState, chat: Chat }) {
	if (tool.status === 'pending-confirmation') {
		return <Approval tool={tool} chat={chat} />;
	}
	// The approval itself is listed as a call; the tool it approved follows.
	if (tool.toolCallId.startsWith('approval:')) {
		return null;
	}
	const failed = tool.status === 'cancelled' || tool.status === 'completed' && !tool.success;
	const done = tool.status === 'completed' || tool.status === 'cancelled';
	const title = (tool.status === 'completed' && display(tool.pastTenseMessage)) || display(tool.invocationMessage) || tool.displayName || tool.toolName;
	const input = tool.status === 'streaming' ? tool.partialInput ?? '' : typeof tool.toolInput === 'string' ? tool.toolInput : '';
	const content = tool.status === 'completed' || tool.status === 'running' ? tool.content ?? [] : [];
	const output = tool.status === 'cancelled'
		? display(tool.reasonMessage)
		: content.flatMap(item => item.type === 'text' && item.text ? [item.text] : []).join('\n') || (tool.status === 'completed' ? tool.error?.message ?? '' : '');
	const files = content.flatMap(fileOf);
	// What the call is about: the agent's own words, or else the file it touched.
	const subject = tool.intention && tool.intention !== title ? tool.intention : files.length ? fileName(files[0].uri, 1) : '';
	return (
		<Fold
			className="tool"
			failed={failed}
			icon={done ? failed ? <CrossIcon /> : <CheckIcon /> : <Spinner />}
			label={<><Markdown text={title} />{subject && <span className="tool-subject"> {subject}</span>}</>}
		>
			{input && <pre className="plain">{pretty(input)}</pre>}
			{output && <pre className="plain">{output}</pre>}
			{files.length > 0 && <FileLinks files={files} />}
			{!input && !output && !files.length && <p className="hint">{done ? 'No output.' : 'Running…'}</p>}
		</Fold>
	);
}

type FileRef = { uri: string, added?: number, removed?: number };

function fileOf(item: ToolResultContent): FileRef[] {
	if (item.type === 'resource') {
		return [{ uri: item.uri }];
	}
	if (item.type === 'fileEdit') {
		const uri = item.after?.uri ?? item.before?.uri;
		return uri ? [{ uri, added: item.diff?.added, removed: item.diff?.removed }] : [];
	}
	return [];
}

/** The last segments of a file URI's path. */
function fileName(uri: string, segments: number): string {
	try {
		return decodeURIComponent(new URL(uri).pathname).split('/').slice(-segments).join('/');
	} catch {
		return uri;
	}
}

function FileLinks({ files }: { files: FileRef[] }) {
	return (
		<ul className="files">
			{files.map((file, index) => (
				<li key={index}>
					<FileIcon />
					<Link href={file.uri} title={fileName(file.uri, Infinity)}>{fileName(file.uri, 2)}</Link>
					{!!file.added && <span className="added">+{file.added}</span>}
					{!!file.removed && <span className="removed">−{file.removed}</span>}
				</li>
			))}
		</ul>
	);
}

function Approval({ tool, chat }: { tool: ToolCallPendingConfirmationState, chat: Chat }) {
	const [busy, setBusy] = useState(false);
	const title = display(tool.confirmationTitle) || tool.displayName || tool.toolName;
	const message = tool.invocationMessage;
	const input = typeof tool.toolInput === 'string' ? tool.toolInput : '';
	const options = tool.options ?? [];
	const answer = (approve: boolean, option?: string) => {
		setBusy(true);
		void chat.confirm(tool.toolCallId, approve, option).finally(() => setBusy(false));
	};
	const body = typeof message === 'string' ? message && message !== title : !!display(message).trim();
	return (
		<div className="card approval" role="group" aria-label="Approval needed">
			<div className="card-header"><ShieldIcon /><div className="card-title"><Markdown text={title} /></div></div>
			{(body || input) && (
				<div className="card-body">
					{/* Plain text is what will run, such as a command line, and keeps its line breaks. */}
					{body && (typeof message === 'string' ? <pre className="plain">{message}</pre> : <Markdown text={display(message)} />)}
					{input && <pre className="plain">{pretty(input)}</pre>}
				</div>
			)}
			<div className="card-actions">
				{options.length
					? options.map(option => (
						<button key={option.id} type="button" disabled={busy} className={option.kind === 'approve' ? 'button' : 'button secondary'} onClick={() => answer(option.kind === 'approve', option.id)}>
							{option.label}
						</button>
					))
					: <>
						<button type="button" disabled={busy} className="button" onClick={() => answer(true)}>Allow</button>
						<button type="button" disabled={busy} className="button secondary" onClick={() => answer(false)}>Deny</button>
					</>}
			</div>
		</div>
	);
}

function initial(question: ChatInputQuestion): unknown {
	switch (question.kind) {
		case 'boolean':
			return question.defaultValue ?? false;
		case 'single-select':
			return question.options.find(option => option.recommended)?.id ?? '';
		case 'multi-select':
			return question.options.filter(option => option.recommended).map(option => option.id);
		default:
			return question.defaultValue ?? '';
	}
}

function Question({ request, chat }: { request: ChatInputRequest, chat: Chat }) {
	const questions = request.questions ?? [];
	const [values, setValues] = useState<Record<string, unknown>>(() => Object.fromEntries(questions.map(question => [question.id, initial(question)])));
	const [busy, setBusy] = useState(false);
	const send = (content?: Record<string, unknown>) => {
		setBusy(true);
		void chat.answer(request, content).finally(() => setBusy(false));
	};
	const submit = (event: FormEvent) => {
		event.preventDefault();
		// An empty field is no answer.
		send(Object.fromEntries(Object.entries(values).filter(([, value]) => value !== '')));
	};
	// A single question usually repeats the request's message.
	const heading = request.message && !questions.some(question => question.message === request.message) ? request.message : '';
	return (
		<form className="card question" onSubmit={submit} aria-label="Wingman asks">
			<div className="card-header"><QuestionIcon /><div className="card-title">{heading ? <Markdown text={heading} /> : 'Wingman asks'}</div></div>
			<div className="card-body">
				{request.url && <p><Link href={request.url}>Open link</Link></p>}
				{questions.map(question => (
					<Field key={question.id} question={question} value={values[question.id]} onChange={value => setValues(current => ({ ...current, [question.id]: value }))} />
				))}
			</div>
			<div className="card-actions">
				<button type="submit" disabled={busy} className="button">Submit</button>
				<button type="button" disabled={busy} className="button secondary" onClick={() => send()}>Skip</button>
			</div>
		</form>
	);
}

function Field({ question, value, onChange }: { question: ChatInputQuestion, value: unknown, onChange: (value: unknown) => void }) {
	const label = <span className="field-label">{question.title && question.title !== question.message && <strong>{question.title} </strong>}{question.message}</span>;
	if (question.kind === 'boolean') {
		return <label className="choice"><input type="checkbox" checked={value === true} onChange={event => onChange(event.target.checked)} /><span className="choice-text">{label}</span></label>;
	}
	if (question.kind === 'single-select' || question.kind === 'multi-select') {
		const many = question.kind === 'multi-select';
		const chosen = many ? value as string[] : [value as string];
		const listed = question.options.some(option => option.id === value);
		return (
			<fieldset className="field">
				<legend>{label}</legend>
				{/* Options are rows, as in VS Code's own questions; the inputs keep a form's keys and semantics. */}
				<div className="choices">
					{question.options.map(option => (
						<label key={option.id} className="choice">
							<input
								type={many ? 'checkbox' : 'radio'}
								name={question.id}
								checked={chosen.includes(option.id)}
								onChange={event => onChange(many
									? event.target.checked ? [...chosen, option.id] : chosen.filter(id => id !== option.id)
									: option.id)}
							/>
							<span className="choice-text">
								<span className="choice-label">{option.label}{option.recommended && <span className="badge">Recommended</span>}</span>
								{option.description && <span className="choice-description">{option.description}</span>}
							</span>
						</label>
					))}
				</div>
				{!many && question.allowFreeformInput && (
					<input type="text" className="input" placeholder="Other…" aria-label="Other answer" value={listed ? '' : String(value ?? '')} onChange={event => onChange(event.target.value)} />
				)}
			</fieldset>
		);
	}
	const numeric = question.kind === 'number' || question.kind === 'integer';
	return (
		<label className="field">
			{label}
			<input
				type={numeric ? 'number' : 'text'}
				className="input"
				required={question.required}
				step={numeric ? question.kind === 'integer' ? 1 : 'any' : undefined}
				min={numeric ? question.min : undefined}
				max={numeric ? question.max : undefined}
				minLength={question.kind === 'text' ? question.min : undefined}
				maxLength={question.kind === 'text' ? question.max : undefined}
				value={String(value ?? '')}
				onChange={event => onChange(event.target.value)}
			/>
		</label>
	);
}

function Composer({ view, chat, host, focus, onSend }: { view: View, chat: Chat, host: Host, focus: number, onSend: () => void }) {
	const [text, setText] = useState('');
	const input = useRef<HTMLTextAreaElement>(null);
	const lastFocus = useRef(0);
	const running = !!view.chat?.activeTurn;
	const ready = view.connected && !!view.directory && !!view.agent && !view.opening;
	const current = settings(view.config, view.agent);
	const attachments = useFileAttachments(host, input, ready && !view.sending, setText);

	useLayoutEffect(() => {
		const element = input.current;
		if (element) {
			element.style.height = 'auto';
			element.style.height = `${Math.min(element.scrollHeight, 240)}px`;
		}
	}, [text]);
	useEffect(() => {
		if (ready && focus > lastFocus.current) {
			lastFocus.current = focus;
			input.current?.focus();
		}
	}, [focus, ready]);

	const submit = async () => {
		const message = text.trim();
		if (!message || !ready || view.sending || attachments.attaching) {
			return;
		}
		attachments.close();
		onSend();
		if (await chat.send(message, attachments.files)) {
			setText('');
			attachments.clear();
		}
	};
	const keyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
		if (attachments.keyDown(event)) {
			return;
		}
		if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
			event.preventDefault();
			void submit();
		}
	};

	return (
		<footer className="composer">
			{view.chat && !view.connected && <HostOffline canStart={view.canStartHost} host={host} chat={chat} banner />}
			{view.error && <ErrorMessage onDismiss={() => chat.dismiss()}>{view.error}</ErrorMessage>}
			{attachments.error && <ErrorMessage>{attachments.error}</ErrorMessage>}
			<div className={running ? 'input-box running' : 'input-box'}>
				{/* While a turn runs, light travels around the box, as in VS Code's own chat. */}
				{running && <span className="working-border" aria-hidden="true" />}
				{attachments.suggestions}
				<AttachmentChips items={draftChips(attachments.files, attachments.remove, view.sending)} />
				<textarea
					ref={input}
					rows={1}
					value={text}
					disabled={!ready}
					readOnly={view.sending || attachments.attaching}
					placeholder={running ? 'Queue a follow-up…' : 'Ask Wingman…'}
					aria-label="Message"
					aria-autocomplete="list"
					aria-controls={attachments.listId}
					aria-activedescendant={attachments.activeId}
					onChange={event => {
						setText(event.currentTarget.value);
						attachments.update(event.currentTarget);
					}}
					onSelect={event => attachments.update(event.currentTarget)}
					onBlur={attachments.close}
					onKeyDown={keyDown}
				/>
				<div className="input-toolbar">
					<button type="button" className="icon-button" title="Attach File" aria-label="Attach File" aria-haspopup="listbox" aria-expanded={!!attachments.listId}
						disabled={!ready || view.sending || attachments.attaching} onMouseDown={event => event.preventDefault()} onClick={attachments.open}><AttachIcon /></button>
					<Picker label="Model" value={current.model} options={current.models} disabled={!ready || view.sending} onChange={value => { void chat.configure('model', value); }} />
					<Picker label="Mode" value={current.mode} options={current.modes} disabled={!ready || view.sending} onChange={value => { void chat.configure('mode', value); }} />
					<Picker label="Effort" value={current.effort} options={current.efforts} disabled={!ready || view.sending} onChange={value => { void chat.configure('effort', value); }} />
					<span className="spacer" />
					{/* While a turn runs, a message can still be queued, and the turn stopped. */}
					{(!running || text.trim()) && (
						<button type="button" className={running ? 'button round secondary' : 'button round'} title={running ? 'Queue Message' : 'Send'} aria-label={running ? 'Queue Message' : 'Send'}
							disabled={!ready || !text.trim() || view.sending || attachments.attaching} onClick={() => { void submit(); }}><SendIcon /></button>
					)}
					{running && <button type="button" className="button round" title="Stop" aria-label="Stop" disabled={!ready} onClick={() => { void chat.cancel(); }}><StopIcon /></button>}
				</div>
			</div>
		</footer>
	);
}
