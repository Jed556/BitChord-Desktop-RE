import type { Snippet } from 'svelte';
export type TooltipPosition = 'top' | 'bottom' | 'left' | 'right';
export type TooltipVariant = 'dark' | 'light' | 'fluent' | 'danger';

export interface TooltipOptions {
  text?: string;
  position?: TooltipPosition | 'up' | 'down';
  delay?: number;
  exitDelay?: number;
  arrow?: boolean;
  disabled?: boolean;
  className?: string;
  variant?: TooltipVariant;
  maxWidth?: string;
  interactive?: boolean;
  /** Track the pointer when true; anchor to the element when false. Omit to use the global default. */
  followCursor?: boolean;
}

export interface TooltipCoords {
  top: number;
  left: number;
  actualPosition: TooltipPosition;
}

export interface TooltipState {
  isRendered: boolean;
  isVisible: boolean;
  coords: TooltipCoords;
  options: TooltipOptions;
  contentRevision: number;
  morphContent: boolean;
  followCursor: boolean;
  defaultPosition: TooltipPosition;
}

export interface TooltipProps extends TooltipOptions {
  children: Snippet;
  asChild?: boolean;
}
