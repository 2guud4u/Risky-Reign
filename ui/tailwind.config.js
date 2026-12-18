import { colors } from './src/theme.js';

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx,ts,tsx}'],
  theme: {
    // The whole type scale — replaces Tailwind's, so an off-scale size can
    // only be written as an arbitrary `text-[…]` (don't). Key order is CSS
    // order: a later key wins when two sizes meet on one element.
    //   2xs  badges, counters, micro tags      md    buttons, tabs, emphasis
    //   xs   captions, hints, sub-labels       base  inputs (16px: no iOS zoom), lead text
    //   sm   dense UI text: chips, menus, rows lg+   titles and headings
    fontSize: {
      '2xs': ['10px', { lineHeight: '14px' }],
      xs: ['12px', { lineHeight: '16px' }],
      sm: ['13px', { lineHeight: '18px' }],
      md: ['14px', { lineHeight: '20px' }],
      base: ['16px', { lineHeight: '24px' }],
      lg: ['18px', { lineHeight: '26px' }],
      xl: ['20px', { lineHeight: '28px' }],
      '2xl': ['24px', { lineHeight: '32px' }],
      '3xl': ['30px', { lineHeight: '36px' }],
    },
    extend: {
      colors,
      borderRadius: {
        // Playful, consistent roundness: tags sm, controls md, cards lg/xl,
        // chips stay pill (full). Tailwind's bare `rounded` is off-scale.
        sm: '0.375rem',
        md: '0.75rem',
        lg: '1rem',
        xl: '1.5rem',
      },
      fontFamily: {
        // System stack leaning warm — no web font dep yet, just a nicer fallback order.
        sans: [
          'ui-rounded',
          'system-ui',
          '-apple-system',
          'Segoe UI',
          'Roboto',
          'sans-serif',
        ],
      },
      boxShadow: {
        // Softer, warmer shadows than the default gray. The elevation scale:
        // card = resting controls/chips, pop = anything floating over the
        // board or page (popovers, map buttons, toasts, overlays).
        card: '0 1px 3px rgba(45,37,32,0.08), 0 4px 12px rgba(45,37,32,0.06)',
        pop: '0 4px 12px rgba(45,37,32,0.12), 0 12px 32px rgba(45,37,32,0.10)',
        glow: '0 0 0 3px rgba(212,160,23,0.35)',
      },
      transitionDuration: {
        // Snappy defaults for UI feel; springs handle the bouncy stuff.
        fast: '120ms',
        base: '200ms',
        slow: '320ms',
      },
    },
  },
  // Touch-bar targets: `pointer-coarse:min-h-11` on controls the phone player
  // taps. Fine pointers (mouse/trackpad) keep the dense visual scale.
  plugins: [
    ({ addVariant }) => {
      addVariant('pointer-coarse', '@media (pointer: coarse)');
    },
  ],
};
