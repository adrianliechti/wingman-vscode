import type { ReactNode } from 'react';

// Webviews do not get the editor's icon font, so the few icons are drawn here.
function Icon({ children, className }: { children: ReactNode, className?: string }) {
	return (
		<svg className={className ? `icon ${className}` : 'icon'} viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
			{children}
		</svg>
	);
}

type IconProps = { className?: string };

export const SendIcon = () => <Icon><path d="M8 13V3.5M3.5 8 8 3.5 12.5 8" /></Icon>;
export const StopIcon = () => <Icon><rect x="4.25" y="4.25" width="7.5" height="7.5" rx="1.2" fill="currentColor" stroke="none" /></Icon>;
export const CopyIcon = () => <Icon><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" /><path d="M10.5 5.5v-1A1.5 1.5 0 0 0 9 3H4.5A1.5 1.5 0 0 0 3 4.5V9a1.5 1.5 0 0 0 1.5 1.5h1" /></Icon>;
export const CheckIcon = () => <Icon><path d="m3.5 8.5 3 3 6-7" /></Icon>;
export const CrossIcon = () => <Icon><path d="m4.5 4.5 7 7m0-7-7 7" /></Icon>;
export const AttachIcon = () => <Icon><path d="m6.5 8.5 4-4a1.8 1.8 0 0 1 2.5 2.5L7.5 12.5a3 3 0 0 1-4.25-4.25l5-5" /></Icon>;
export const ChevronIcon = ({ className }: IconProps) => <Icon className={className}><path d="m6 4 4 4-4 4" /></Icon>;
export const ChevronDownIcon = ({ className }: IconProps) => <Icon className={className}><path d="m4 6 4 4 4-4" /></Icon>;
export const ArrowDownIcon = () => <Icon><path d="M8 3v9.5M3.5 8 8 12.5 12.5 8" /></Icon>;
export const FileIcon = () => <Icon><path d="M4 2.5h4.75L12 5.75v7.75H4z" /><path d="M8.5 2.5v3.5H12" /></Icon>;
export const SparkleIcon = () => <Icon><path d="M8 2.5c.4 2.9 2.1 4.6 5 5-2.9.4-4.6 2.1-5 5-.4-2.9-2.1-4.6-5-5 2.9-.4 4.6-2.1 5-5z" /></Icon>;
export const ShieldIcon = () => <Icon><path d="M8 2 3.5 3.75v3.5c0 3 1.9 5.25 4.5 6.25 2.6-1 4.5-3.25 4.5-6.25v-3.5z" /><path d="M8 5.5v3M8 10.75v.01" /></Icon>;
export const QuestionIcon = () => <Icon><circle cx="8" cy="8" r="5.75" /><path d="M6.3 6.4a1.75 1.75 0 1 1 2.45 1.6c-.5.22-.75.6-.75 1.1v.15M8 11.1v.01" /></Icon>;
export const ErrorIcon = () => <Icon><circle cx="8" cy="8" r="5.75" /><path d="M8 5v3.5M8 10.9v.01" /></Icon>;
/** Announced as running, unless `decorative` because the text beside it says what is happening. */
export const Spinner = ({ decorative }: { decorative?: boolean }) => decorative
	? <span className="spinner" aria-hidden="true" />
	: <span className="spinner" role="status" aria-label="Running" />;
