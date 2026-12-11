import { useEffect, useId, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent } from 'react';

import type { Option } from './chat';
import { CheckIcon, ChevronDownIcon } from './icons';

/**
 * A picker like those below VS Code's chat input: a quiet button that opens a
 * themed list, laid over the panel above the button where there is room.
 */
export function Picker({ label, value, options, disabled, onChange }: { label: string, value: string, options: Option[], disabled: boolean, onChange: (value: string) => void }) {
	const [open, setOpen] = useState(false);
	const [active, setActive] = useState(0);
	// The active option is outlined while the keyboard moves it, as in VS Code's menus.
	const [keyboard, setKeyboard] = useState(false);
	const root = useRef<HTMLSpanElement>(null);
	const button = useRef<HTMLButtonElement>(null);
	const menu = useRef<HTMLDivElement>(null);
	const list = useRef<HTMLUListElement>(null);
	const id = useId();
	// The host may run a value it does not list, such as its default.
	const items = !value || options.some(option => option.id === value) ? options : [{ id: value, label: value }, ...options];
	const current = items.find(option => option.id === value)?.label ?? label;
	const expanded = open && !disabled && items.length > 0;

	const show = (byKeyboard: boolean) => {
		setActive(Math.max(0, items.findIndex(option => option.id === value)));
		setKeyboard(byKeyboard);
		setOpen(true);
	};
	const close = (refocus: boolean) => {
		setOpen(false);
		if (refocus) {
			button.current?.focus();
		}
	};
	const choose = (index: number) => {
		const chosen = items[index];
		close(true);
		if (chosen && chosen.id !== value) {
			onChange(chosen.id);
		}
	};

	// Opens toward the side with more room, and stays inside the panel.
	useLayoutEffect(() => {
		const anchor = button.current?.getBoundingClientRect();
		const element = menu.current;
		if (!expanded || !anchor || !element) {
			return;
		}
		const above = anchor.top - 8;
		const below = window.innerHeight - anchor.bottom - 8;
		const up = above >= below;
		element.dataset.side = up ? 'top' : 'bottom';
		element.style.maxHeight = `${Math.max(80, Math.min(320, up ? above : below))}px`;
		element.style.minWidth = `${Math.max(160, anchor.width)}px`;
		element.style.top = up ? '' : `${anchor.bottom + 4}px`;
		element.style.bottom = up ? `${window.innerHeight - anchor.top + 4}px` : '';
		element.style.left = `${Math.max(8, Math.min(anchor.left, window.innerWidth - element.offsetWidth - 8))}px`;
		list.current?.focus({ preventScroll: true });
	}, [expanded]);
	useEffect(() => {
		if (!expanded) {
			return;
		}
		const outside = (event: PointerEvent) => {
			if (!root.current?.contains(event.target as Node)) {
				setOpen(false);
			}
		};
		const dismiss = () => setOpen(false);
		document.addEventListener('pointerdown', outside, true);
		window.addEventListener('resize', dismiss);
		window.addEventListener('blur', dismiss);
		return () => {
			document.removeEventListener('pointerdown', outside, true);
			window.removeEventListener('resize', dismiss);
			window.removeEventListener('blur', dismiss);
		};
	}, [expanded]);
	useEffect(() => {
		if (expanded) {
			document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: 'nearest' });
		}
	}, [expanded, active, id]);

	if (!options.length) {
		return null;
	}

	const buttonKey = (event: KeyboardEvent<HTMLButtonElement>) => {
		if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			event.preventDefault();
			show(true);
		}
	};
	const listKey = (event: KeyboardEvent<HTMLUListElement>) => {
		const count = items.length;
		switch (event.key) {
			case 'ArrowDown':
				setActive(index => (index + 1) % count);
				break;
			case 'ArrowUp':
				setActive(index => (index + count - 1) % count);
				break;
			case 'Home':
			case 'PageUp':
				setActive(0);
				break;
			case 'End':
			case 'PageDown':
				setActive(count - 1);
				break;
			case 'Enter':
			case ' ':
				choose(active);
				break;
			case 'Escape':
				close(true);
				break;
			case 'Tab':
				// Focus returns to the button, from where Tab moves on as usual.
				close(true);
				return;
			default: {
				// Typing a letter moves to the next option that starts with it.
				if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) {
					return;
				}
				const key = event.key.toLowerCase();
				const next = items.map((_, offset) => (active + 1 + offset) % count).find(index => items[index].label.toLowerCase().startsWith(key));
				if (next !== undefined) {
					setActive(next);
				}
			}
		}
		setKeyboard(true);
		event.preventDefault();
		event.stopPropagation();
	};
	const blur = (event: FocusEvent<HTMLUListElement>) => {
		if (!root.current?.contains(event.relatedTarget)) {
			setOpen(false);
		}
	};

	return (
		<span className="picker" ref={root}>
			<button
				ref={button}
				type="button"
				className="picker-button"
				title={label}
				aria-label={`${label}: ${current}`}
				aria-haspopup="listbox"
				aria-expanded={expanded}
				aria-controls={expanded ? `${id}-list` : undefined}
				disabled={disabled}
				// A click from the keyboard, with Enter or Space, has no pointer position.
				onClick={event => expanded ? close(true) : show(event.detail === 0)}
				onKeyDown={buttonKey}
			>
				<span className="picker-value">{current}</span>
				<ChevronDownIcon />
			</button>
			{expanded && (
				<div className="menu" ref={menu}>
					<div className="menu-header" id={`${id}-header`}>{label}</div>
					<ul
						ref={list}
						id={`${id}-list`}
						role="listbox"
						tabIndex={-1}
						aria-labelledby={`${id}-header`}
						aria-activedescendant={`${id}-${active}`}
						data-keyboard={keyboard || undefined}
						onKeyDown={listKey}
						onBlur={blur}
					>
						{items.map((option, index) => (
							<li
								key={option.id}
								id={`${id}-${index}`}
								role="option"
								aria-selected={option.id === value}
								data-active={index === active || undefined}
								title={option.label}
								onMouseMove={() => {
									setActive(index);
									setKeyboard(false);
								}}
								onMouseDown={event => event.preventDefault()}
								onClick={() => choose(index)}
							>
								<CheckIcon />
								<span>{option.label}</span>
							</li>
						))}
					</ul>
				</div>
			)}
		</span>
	);
}
