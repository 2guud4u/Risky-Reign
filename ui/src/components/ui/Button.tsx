import React from 'react';

type Variant =
  | 'primary'
  | 'confirm'
  | 'success'
  | 'secondary'
  | 'danger'
  | 'decline'
  | 'ghost'
  | 'menu'
  | 'menuDanger'
  | 'icon'
  | 'outline'
  | 'unstyled';
type Size = 'sm' | 'md' | 'lg';

const variantClass: Record<Variant, string> = {
  // Gold — the one main action on a screen (Create, Start, Confirm).
  primary:
    'bg-gold text-ink font-bold hover:bg-gold-soft active:bg-gold-deep active:text-white shadow-card',
  // Sky — commit inside an in-game dialog or panel (Send, Fire, Take offer).
  confirm: 'bg-sky text-white font-semibold hover:bg-sky-soft shadow-card',
  // Build green — accept / go (Accept trade, Trade with Bank, Resume).
  success: 'bg-phase-build text-white font-bold hover:bg-phase-build/80 shadow-card',
  secondary:
    'bg-canvas-raised text-ink border border-ink-faint/40 hover:bg-canvas-sunken font-semibold shadow-card',
  danger:
    'bg-clay text-white font-bold hover:bg-clay-soft shadow-card',
  // Clay outline — the quiet "no" beside an accept (Decline).
  decline:
    'bg-canvas-raised text-clay border border-clay-soft font-semibold hover:bg-clay-pale',
  ghost:
    'bg-transparent text-ink-soft hover:bg-canvas-sunken font-semibold',
  // A row in a popover menu: full width, icon + label, start-aligned.
  menu:
    'w-full bg-transparent text-ink-soft hover:bg-canvas-sunken hover:text-ink font-semibold',
  // The exit row (Leave game): clay text, clay wash on hover.
  menuDanger: 'w-full bg-transparent text-clay-deep hover:bg-clay-pale font-semibold',
  icon:
    'bg-canvas-raised text-ink-soft border border-ink-faint/40 hover:bg-canvas-sunken shadow-card',
  // Sky-outline action — the "Assign …" / confirm-less action in palettes.
  outline:
    'bg-sky-pale text-sky border border-sky font-semibold hover:bg-sky-soft/40',
  // No chrome at all — for wrappers around rich content (dice, card faces,
  // drag chips) that style themselves.
  unstyled: '',
};

const sizeClass: Record<Size, string> = {
  // min-h-11 (44px) on coarse pointers: the primary audience plays on phones,
  // and 24-32px targets miss the touch bar. Visual density is unchanged on
  // fine pointers.
  sm: 'px-2.5 py-1 text-xs rounded-md pointer-coarse:min-h-11',
  md: 'px-3.5 py-2 text-md rounded-md pointer-coarse:min-h-11',
  lg: 'px-5 py-3 text-base rounded-lg',
};

/** Menu rows have one size of their own (dense, but a full touch row). */
const menuSize = 'px-2.5 py-2 text-sm rounded-md';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  /** Icon to render left of children (lucide-react node). */
  icon?: React.ReactNode;
}

/** Shared button. All screens render through this — never raw <button> with
 * ad-hoc classes. Variant picks the role (primary/confirm/success/danger/…),
 * size picks the scale. `aria-disabled` dims like `disabled` but stays
 * clickable, for buttons that explain why they can't act. */
const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ variant = 'secondary', size = 'md', icon, className = '', children, ...rest }, ref) => {
    const chrome =
      variant === 'unstyled'
        ? 'justify-center'
        : `${variant === 'menu' || variant === 'menuDanger' ? `justify-start ${menuSize}` : `justify-center ${sizeClass[size]}`} aria-disabled:opacity-50 aria-disabled:cursor-not-allowed`;
    return (
      <button
        ref={ref}
        type="button"
        className={`inline-flex items-center gap-1.5 transition-[background-color,border-color,color,opacity,box-shadow,transform] duration-fast cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed disabled:pointer-events-none ${variantClass[variant]} ${chrome} ${className}`}
        {...rest}
      >
        {icon}
        {children}
      </button>
    );
  }
);
Button.displayName = 'Button';
export default Button;
