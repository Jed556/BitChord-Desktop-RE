import { useTooltipStore } from './tooltipStore';
import type { TooltipCoords, TooltipOptions, TooltipPosition } from './types';

class TooltipManager {
  private currentTarget: HTMLElement | null = null;
  private targetRevision = 0;
  private enterTimeout: ReturnType<typeof setTimeout> | null = null;
  private exitTimeout: ReturnType<typeof setTimeout> | null = null;
  private handoffTimeout: ReturnType<typeof setTimeout> | null = null;
  private tooltipEl: HTMLElement | null = null;
  private listenersAttached = false;
  private globalInitialized = false;
  private lastMousePos = { x: 0, y: 0 };
  private pointerTriggered = false;
  private rafPending = false;
  private globalObserver: MutationObserver | null = null;
  private globalController: AbortController | null = null;
  private clearClickSuppression: (() => void) | null = null;
  private activeGlobalTarget: HTMLElement | null = null;
  private clickSuppressedTarget: HTMLElement | null = null;

  get isRendered(): boolean {
    return useTooltipStore.getState().isRendered;
  }
  set isRendered(val: boolean) {
    useTooltipStore.setState({ isRendered: val });
  }

  get isVisible(): boolean {
    return useTooltipStore.getState().isVisible;
  }
  set isVisible(val: boolean) {
    useTooltipStore.setState({ isVisible: val });
  }

  get coords(): TooltipCoords {
    return useTooltipStore.getState().coords;
  }
  set coords(val: TooltipCoords) {
    useTooltipStore.setState({ coords: val });
  }

  get options(): TooltipOptions {
    return useTooltipStore.getState().options;
  }
  set options(val: TooltipOptions) {
    useTooltipStore.setState({ options: val });
  }

  get contentRevision(): number {
    return useTooltipStore.getState().contentRevision;
  }
  set contentRevision(val: number) {
    useTooltipStore.setState({ contentRevision: val });
  }

  get morphContent(): boolean {
    return useTooltipStore.getState().morphContent;
  }
  set morphContent(val: boolean) {
    useTooltipStore.setState({ morphContent: val });
  }

  get followCursor(): boolean {
    return useTooltipStore.getState().followCursor;
  }
  set followCursor(val: boolean) {
    useTooltipStore.setState({ followCursor: val });
  }

  get defaultPosition(): TooltipPosition {
    return useTooltipStore.getState().defaultPosition;
  }
  set defaultPosition(val: TooltipPosition) {
    useTooltipStore.setState({ defaultPosition: val });
  }

  isCurrentTarget(el: HTMLElement | null): boolean {
    return this.currentTarget === el;
  }

  /** Restore or initialize focus without displaying a tooltip for the transition. */
  focusWithoutTooltip(target: HTMLElement | null) {
    target?.focus({ preventScroll: true });
    this.hide(true);
    this.activeGlobalTarget = null;
  }

  setFollowCursor(val: boolean) {
    this.followCursor = val;
    this.updatePosition();
  }

  setDefaultPosition(pos: TooltipPosition) {
    this.defaultPosition = pos;
    this.updatePosition();
  }

  registerTooltipElement(el: HTMLElement | null) {
    this.tooltipEl = el;
    if (el) {
      this.updatePosition();
    }
  }

  updateOptionsAfterUpdate(target: HTMLElement, options: TooltipOptions) {
    const revision = this.targetRevision;
    queueMicrotask(() => {
      if (this.currentTarget !== target || this.targetRevision !== revision) return;
      if (options.text !== this.options.text) {
        this.morphContent = this.isVisible;
        this.contentRevision++;
      }
      this.options = options;
      this.updatePosition();
      requestAnimationFrame(() => {
        if (this.currentTarget === target && this.targetRevision === revision) {
          this.updatePosition();
        }
      });
    });
  }

  private get shouldFollow(): boolean {
    return this.pointerTriggered && (this.options.followCursor ?? this.followCursor);
  }

  updateCurrentText(text: string) {
    if (!this.currentTarget || !this.isRendered) return;
    if (
      this.currentTarget.getAttribute('data-tooltip-disabled') === 'true' ||
      this.currentTarget.getAttribute('data-tooltip-disabled') === '' ||
      Boolean(
        this.currentTarget.closest?.('[data-tooltip-disabled="true"], [data-tooltip-disabled=""]'),
      )
    ) {
      this.hide();
      return;
    }
    if (text === this.options.text) return;
    this.morphContent = this.isVisible;
    this.contentRevision++;
    this.options = { ...this.options, text };
    this.updatePosition();
    requestAnimationFrame(() => {
      this.updatePosition();
    });
  }

  show(target: HTMLElement, opts: TooltipOptions | string, mouseEvent?: MouseEvent) {
    if (
      typeof document !== 'undefined' &&
      document.documentElement.classList.contains('theme-revealing')
    ) {
      this.hide(true);
      return;
    }
    const parsedOpts: TooltipOptions = typeof opts === 'string' ? { text: opts } : opts;

    // Check disabled condition
    const isAttrDisabled =
      target.getAttribute('data-tooltip-disabled') === 'true' ||
      target.getAttribute('data-tooltip-disabled') === '' ||
      Boolean(target.closest?.('[data-tooltip-disabled="true"], [data-tooltip-disabled=""]'));

    if (parsedOpts.disabled || isAttrDisabled || !parsedOpts.text || !parsedOpts.text.trim()) {
      this.hide();
      return;
    }

    this.targetRevision++;
    this.pointerTriggered = Boolean(mouseEvent);
    if (mouseEvent) {
      this.lastMousePos = { x: mouseEvent.clientX, y: mouseEvent.clientY };
    }

    // Bridge small gaps between controls without starting an exit animation.
    const previous = this.currentTarget?.getBoundingClientRect();
    const next = target.getBoundingClientRect();
    const distance = previous
      ? Math.hypot(
          Math.max(0, previous.left - next.right, next.left - previous.right),
          Math.max(0, previous.top - next.bottom, next.top - previous.bottom),
        )
      : Infinity;
    const isAlreadyActive = this.isVisible && distance <= 120;
    const initialDelay = isAlreadyActive ? 0 : (parsedOpts.delay ?? 80);

    if (this.handoffTimeout) {
      clearTimeout(this.handoffTimeout);
      this.handoffTimeout = null;
    }

    if (this.exitTimeout) {
      clearTimeout(this.exitTimeout);
      this.exitTimeout = null;
    }
    if (this.enterTimeout) {
      clearTimeout(this.enterTimeout);
      this.enterTimeout = null;
    }

    this.morphContent = isAlreadyActive;
    this.contentRevision++;
    if (!isAlreadyActive) this.isVisible = false;
    this.currentTarget = target;
    this.options = parsedOpts;

    if (isAlreadyActive) {
      this.updatePosition();
      return;
    }

    const currentRev = this.targetRevision;
    this.enterTimeout = setTimeout(() => {
      if (this.targetRevision !== currentRev) return;
      this.updatePosition();
      this.isRendered = true;
      this.attachListeners();

      const activate = () => {
        if (this.currentTarget === target && this.targetRevision === currentRev) {
          this.updatePosition();
          this.isVisible = true;
        }
      };

      if (typeof requestAnimationFrame !== 'undefined') {
        requestAnimationFrame(() => {
          requestAnimationFrame(activate);
        });
      } else {
        activate();
      }
    }, initialDelay);
  }

  hideAfterUpdate(immediate = false, target = this.currentTarget) {
    const revision = this.targetRevision;
    queueMicrotask(() => {
      if (this.currentTarget === target && this.targetRevision === revision) {
        this.hide(immediate);
      }
    });
  }

  hide(immediate = false) {
    if (this.enterTimeout) {
      clearTimeout(this.enterTimeout);
      this.enterTimeout = null;
    }
    if (this.exitTimeout) {
      clearTimeout(this.exitTimeout);
      this.exitTimeout = null;
    }

    if (this.handoffTimeout) {
      clearTimeout(this.handoffTimeout);
      this.handoffTimeout = null;
    }

    if (!immediate && this.isVisible) {
      this.handoffTimeout = setTimeout(() => {
        this.handoffTimeout = null;
        this.dismiss();
      }, 120);
      return;
    }

    this.dismiss(immediate);
  }

  private dismiss(immediate = false) {
    this.currentTarget = null;
    if (this.activeGlobalTarget && !this.activeGlobalTarget.isConnected) {
      this.activeGlobalTarget = null;
    }
    this.isVisible = false;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    const hasNoAnimations =
      typeof document !== 'undefined' &&
      (document.documentElement.classList.contains('no-animations') ||
        document.documentElement.classList.contains('reduce-animation') ||
        document.documentElement.dataset.reduceAnimation === 'true');

    const exitDelay =
      immediate || prefersReducedMotion || hasNoAnimations ? 0 : (this.options.exitDelay ?? 150);

    if (exitDelay <= 0 || !this.isRendered) {
      this.isRendered = false;
      this.detachListeners();
    } else {
      this.exitTimeout = setTimeout(() => {
        this.isRendered = false;
        this.detachListeners();
      }, exitDelay);
    }
  }

  updateMousePosition(e: MouseEvent) {
    this.lastMousePos = { x: e.clientX, y: e.clientY };
    if (this.currentTarget?.contains(e.target as Node | null)) {
      this.pointerTriggered = true;
    }

    if (this.shouldFollow && this.currentTarget && this.isRendered) {
      if (!this.rafPending) {
        this.rafPending = true;
        requestAnimationFrame(() => {
          this.rafPending = false;
          this.updatePosition();
        });
      }
    }
  }

  updatePosition = () => {
    if (!this.currentTarget || typeof window === 'undefined') return;
    if (!this.currentTarget.isConnected) {
      this.hide(true);
      this.activeGlobalTarget = null;
      return;
    }

    const rect = this.currentTarget.getBoundingClientRect();

    // If target is unmounted, collapsed to 0, or completely outside viewport
    const winWidth = window.innerWidth || 1024;
    const winHeight = window.innerHeight || 768;

    if (rect.bottom < 0 || rect.top > winHeight || rect.right < 0 || rect.left > winWidth) {
      this.hide(true);
      return;
    }

    const tooltipEl = this.tooltipEl;
    const tooltipWidth = tooltipEl ? tooltipEl.offsetWidth : 120;
    const tooltipHeight = tooltipEl ? tooltipEl.offsetHeight : 28;
    const gap = this.options.arrow ? 8 : 6;

    const rawPos = (this.options.position as string) || this.defaultPosition || 'top';
    let targetPos: TooltipPosition =
      rawPos === 'up' ? 'top' : rawPos === 'down' ? 'bottom' : (rawPos as TooltipPosition);

    const { x: cursorX, y: cursorY } = this.lastMousePos;

    let top = 0;
    let left = 0;

    if (this.shouldFollow) {
      if (targetPos === 'top') {
        top = cursorY - gap - 6;
        left = cursorX;
        if (top - tooltipHeight < 8) {
          targetPos = 'bottom';
          top = cursorY + gap + 18;
        }
      } else if (targetPos === 'bottom') {
        top = cursorY + gap + 18;
        left = cursorX;
        if (top + tooltipHeight > winHeight - 8) {
          targetPos = 'top';
          top = cursorY - gap - 6;
        }
      } else if (targetPos === 'left') {
        top = cursorY;
        left = cursorX - gap - 12;
        if (left - tooltipWidth < 8) {
          targetPos = 'right';
          left = cursorX + gap + 12;
        }
      } else if (targetPos === 'right') {
        top = cursorY;
        left = cursorX + gap + 12;
        if (left + tooltipWidth > winWidth - 8) {
          targetPos = 'left';
          left = cursorX - gap - 12;
        }
      }
    } else {
      if (targetPos === 'top') {
        top = rect.top - gap;
        left = rect.left + rect.width / 2;
        if (top - tooltipHeight < 8) {
          targetPos = 'bottom';
          top = rect.bottom + gap;
        }
      } else if (targetPos === 'bottom') {
        top = rect.bottom + gap;
        left = rect.left + rect.width / 2;
        if (top + tooltipHeight > winHeight - 8) {
          targetPos = 'top';
          top = rect.top - gap;
        }
      } else if (targetPos === 'left') {
        left = rect.left - gap;
        top = rect.top + rect.height / 2;
        if (left - tooltipWidth < 8) {
          targetPos = 'right';
          left = rect.right + gap;
        }
      } else if (targetPos === 'right') {
        left = rect.right + gap;
        top = rect.top + rect.height / 2;
        if (left + tooltipWidth > winWidth - 8) {
          targetPos = 'left';
          left = rect.left - gap;
        }
      }
    }

    // Boundary containment
    if (targetPos === 'top') {
      if (top - tooltipHeight < 8) top = tooltipHeight + 8;
      else if (top > winHeight - 8) top = winHeight - 8;
    } else if (targetPos === 'bottom') {
      if (top < 8) top = 8;
      else if (top + tooltipHeight > winHeight - 8) top = winHeight - tooltipHeight - 8;
    }

    if (targetPos === 'top' || targetPos === 'bottom') {
      const halfWidth = tooltipWidth / 2;
      const minLeft = halfWidth + 8;
      const maxLeft = winWidth - halfWidth - 8;
      if (left < minLeft) left = minLeft;
      else if (left > maxLeft) left = maxLeft;
    }

    if (targetPos === 'left') {
      if (left - tooltipWidth < 8) left = tooltipWidth + 8;
      else if (left > winWidth - 8) left = winWidth - 8;
    } else if (targetPos === 'right') {
      if (left < 8) left = 8;
      else if (left + tooltipWidth > winWidth - 8) left = winWidth - tooltipWidth - 8;
    }

    if (targetPos === 'left' || targetPos === 'right') {
      const halfHeight = tooltipHeight / 2;
      const minTop = halfHeight + 8;
      const maxTop = winHeight - halfHeight - 8;
      if (top < minTop) top = minTop;
      else if (top > maxTop) top = maxTop;
    }

    this.coords = {
      top,
      left,
      actualPosition: targetPos,
    };
  };

  private handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      this.hide(true);
    }
  };

  private attachListeners() {
    if (this.listenersAttached || typeof window === 'undefined') return;
    window.addEventListener('scroll', this.updatePosition, true);
    window.addEventListener('resize', this.updatePosition);
    window.addEventListener('keydown', this.handleKeyDown);
    this.listenersAttached = true;
  }

  private detachListeners() {
    if (!this.listenersAttached || typeof window === 'undefined') return;
    window.removeEventListener('scroll', this.updatePosition, true);
    window.removeEventListener('resize', this.updatePosition);
    window.removeEventListener('keydown', this.handleKeyDown);
    this.listenersAttached = false;
  }

  processTitleElement = (el: HTMLElement | null) => {
    if (!el || !el.hasAttribute || !el.hasAttribute('title')) return;
    const title = el.getAttribute('title');
    if (title !== null && title.trim()) {
      el.setAttribute('data-tooltip', title);
      el.setAttribute('data-amp-tooltip', title);
      if (!el.hasAttribute('aria-label')) {
        el.setAttribute('aria-label', title);
      }
      el.removeAttribute('title');

      if (this.currentTarget === el || this.activeGlobalTarget === el) {
        this.updateCurrentText(title);
      }
    } else {
      el.removeAttribute('title');
      el.removeAttribute('data-tooltip');
      el.removeAttribute('data-amp-tooltip');
      if (this.currentTarget === el || this.activeGlobalTarget === el) {
        this.hide(true);
        this.activeGlobalTarget = null;
      }
    }
  };

  sweepTitles(root: ParentNode = document) {
    if (!root || typeof root.querySelectorAll !== 'function') return;
    root.querySelectorAll('[title]').forEach((el) => {
      this.processTitleElement(el as HTMLElement);
    });
  }

  initGlobal() {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    this.sweepTitles(document);

    if (this.globalInitialized) return;
    this.globalInitialized = true;
    this.globalController = new AbortController();
    const signal = this.globalController.signal;

    // Continuous MutationObserver
    if (typeof document !== 'undefined' && document.body && !this.globalObserver) {
      this.globalObserver = new MutationObserver((mutations) => {
        for (const m of mutations) {
          if (m.type === 'attributes') {
            if (m.attributeName === 'title') {
              this.processTitleElement(m.target as HTMLElement);
            } else if (
              m.attributeName === 'data-tooltip' ||
              m.attributeName === 'data-amp-tooltip' ||
              m.attributeName === 'data-bitchord-tooltip'
            ) {
              const el = m.target as HTMLElement;
              if (this.currentTarget === el) {
                const text =
                  el.getAttribute('data-tooltip') ||
                  el.getAttribute('data-amp-tooltip') ||
                  el.getAttribute('data-bitchord-tooltip') ||
                  '';
                if (text.trim()) this.updateCurrentText(text);
                else {
                  this.hide(true);
                  this.activeGlobalTarget = null;
                }
              }
            } else if (m.attributeName === 'data-tooltip-disabled') {
              const el = m.target as HTMLElement;
              const isDisabled =
                el.getAttribute('data-tooltip-disabled') === 'true' ||
                el.getAttribute('data-tooltip-disabled') === '';
              if (isDisabled) {
                if (
                  this.currentTarget === el ||
                  this.activeGlobalTarget === el ||
                  (this.currentTarget && el.contains(this.currentTarget)) ||
                  (this.activeGlobalTarget && el.contains(this.activeGlobalTarget))
                ) {
                  this.hide();
                  this.activeGlobalTarget = null;
                }
              }
            } else if (
              m.attributeName === 'data-tooltip-follow' ||
              m.attributeName === 'data-tooltip-position' ||
              m.attributeName === 'data-position'
            ) {
              const el = m.target as HTMLElement;
              if (this.currentTarget === el && this.activeGlobalTarget === el) {
                const followAttr = el.getAttribute('data-tooltip-follow');
                this.options = {
                  ...this.options,
                  followCursor:
                    followAttr === 'true' ? true : followAttr === 'false' ? false : undefined,
                  position: (el.getAttribute('data-tooltip-position') ||
                    el.getAttribute('data-position') ||
                    undefined) as TooltipOptions['position'],
                };
                this.updatePosition();
              }
            }
          } else if (m.type === 'childList') {
            m.addedNodes.forEach((node) => {
              if (node.nodeType === 1) {
                const el = node as HTMLElement;
                if (el.hasAttribute && el.hasAttribute('title')) {
                  this.processTitleElement(el);
                }
                el.querySelectorAll?.('[title]').forEach((child) => {
                  this.processTitleElement(child as HTMLElement);
                });
              }
            });
          }
        }
        if (this.currentTarget && !this.currentTarget.isConnected) {
          this.hide(true);
          this.activeGlobalTarget = null;
        }
        if (this.activeGlobalTarget && !this.activeGlobalTarget.isConnected) {
          this.activeGlobalTarget = null;
        }
        if (this.clickSuppressedTarget && !this.clickSuppressedTarget.isConnected) {
          this.clearClickSuppression?.();
        }
      });

      this.globalObserver.observe(document.body, {
        attributes: true,
        childList: true,
        subtree: true,
        attributeFilter: [
          'title',
          'data-tooltip',
          'data-amp-tooltip',
          'data-bitchord-tooltip',
          'data-tooltip-disabled',
          'data-tooltip-follow',
          'data-tooltip-position',
          'data-position',
        ],
      });
    }

    // Mouse movement
    window.addEventListener(
      'mousemove',
      (e: MouseEvent) => {
        this.updateMousePosition(e);
      },
      { capture: true, passive: true, signal },
    );

    // Click suppression
    window.addEventListener(
      'click',
      (e: MouseEvent) => {
        const raw = e.target as HTMLElement | null;
        const clickedControl = raw?.closest?.(
          'button, [data-tooltip], [data-amp-tooltip], [data-bitchord-tooltip], [title], a, input, select, textarea, .glass-pill, .desktop-caption-buttons',
        ) as HTMLElement | null;

        if (clickedControl) {
          this.clearClickSuppression?.();
          this.hide(true);
          this.activeGlobalTarget = null;
          this.clickSuppressedTarget = clickedControl;
          const clearClickSuppression = () => {
            if (this.clickSuppressedTarget === clickedControl) {
              this.clickSuppressedTarget = null;
            }
            clickedControl.removeEventListener('mouseleave', clearClickSuppression);
            clickedControl.removeEventListener('pointerleave', clearClickSuppression);
            clickedControl.removeEventListener('blur', clearClickSuppression);
            this.clearClickSuppression = null;
          };
          this.clearClickSuppression = clearClickSuppression;
          clickedControl.addEventListener('mouseleave', clearClickSuppression, { once: true });
          clickedControl.addEventListener('pointerleave', clearClickSuppression, { once: true });
          clickedControl.addEventListener('blur', clearClickSuppression, { once: true });
          return;
        }

        requestAnimationFrame(() => {
          const target = this.currentTarget || this.activeGlobalTarget;
          if (!target) return;
          if (target.hasAttribute('title')) {
            this.processTitleElement(target);
          } else if (target.hasAttribute('data-tooltip')) {
            const text = target.getAttribute('data-tooltip') || '';
            if (text && text !== this.options.text) {
              this.updateCurrentText(text);
            }
          }
        });
      },
      { capture: true, signal },
    );

    // Mouseover
    window.addEventListener(
      'mouseover',
      (e: MouseEvent) => {
        const raw = e.target as HTMLElement | null;
        if (!raw) return;

        if (
          this.clickSuppressedTarget &&
          (raw === this.clickSuppressedTarget || this.clickSuppressedTarget.contains(raw))
        ) {
          return;
        }

        const disabledParent = raw.closest?.(
          '[data-tooltip-disabled="true"], [data-tooltip-disabled=""]',
        );
        if (disabledParent) {
          if (this.activeGlobalTarget) {
            this.hide();
            this.activeGlobalTarget = null;
          }
          return;
        }

        const target = raw.closest?.(
          '[title], [data-tooltip], [data-amp-tooltip], [data-bitchord-tooltip]',
        ) as HTMLElement | null;
        if (!target) {
          if (this.activeGlobalTarget) {
            this.hide();
            this.activeGlobalTarget = null;
          }
          return;
        }

        if (
          target.getAttribute('data-tooltip-disabled') === 'true' ||
          target.getAttribute('data-tooltip-disabled') === '' ||
          Boolean(target.closest?.('[data-tooltip-disabled="true"], [data-tooltip-disabled=""]'))
        ) {
          if (this.activeGlobalTarget) {
            this.hide();
            this.activeGlobalTarget = null;
          }
          return;
        }

        this.lastMousePos = { x: e.clientX, y: e.clientY };
        this.processTitleElement(target);

        if (target === this.activeGlobalTarget) return;
        this.activeGlobalTarget = target;

        const text =
          target.getAttribute('data-tooltip') ||
          target.getAttribute('data-amp-tooltip') ||
          target.getAttribute('data-bitchord-tooltip') ||
          '';

        if (!text || !text.trim()) {
          this.hide();
          return;
        }

        const position = (target.getAttribute('data-tooltip-position') ||
          target.getAttribute('data-position') ||
          undefined) as TooltipPosition | undefined;
        const arrow = target.hasAttribute('data-tooltip-arrow');
        const variant = (target.getAttribute('data-tooltip-variant') as any) || 'dark';
        const followAttr = target.getAttribute('data-tooltip-follow');
        const followCursor =
          followAttr === 'true' ? true : followAttr === 'false' ? false : undefined;

        this.show(
          target,
          {
            text,
            position,
            arrow,
            variant,
            followCursor,
          },
          e,
        );
      },
      { capture: true, signal },
    );

    // Mouseout
    window.addEventListener(
      'mouseout',
      (e: MouseEvent) => {
        if (!this.activeGlobalTarget) return;
        const related = e.relatedTarget as HTMLElement | null;
        if (related && this.activeGlobalTarget.contains(related)) return;

        this.hideAfterUpdate();
        this.activeGlobalTarget = null;
      },
      { capture: true, signal },
    );

    // Focusin
    window.addEventListener(
      'focusin',
      (e: FocusEvent) => {
        const target = (e.target as HTMLElement | null)?.closest?.(
          '[data-tooltip], [data-amp-tooltip], [data-bitchord-tooltip], [title]',
        ) as HTMLElement | null;
        if (!target) return;

        if (
          this.clickSuppressedTarget &&
          (target === this.clickSuppressedTarget || this.clickSuppressedTarget.contains(target))
        ) {
          return;
        }

        if (
          target.getAttribute('data-tooltip-disabled') === 'true' ||
          target.getAttribute('data-tooltip-disabled') === '' ||
          Boolean(target.closest?.('[data-tooltip-disabled="true"], [data-tooltip-disabled=""]'))
        ) {
          return;
        }

        this.processTitleElement(target);
        const text =
          target.getAttribute('data-tooltip') ||
          target.getAttribute('data-amp-tooltip') ||
          target.getAttribute('data-bitchord-tooltip') ||
          '';

        if (text && text.trim()) {
          const position = (target.getAttribute('data-tooltip-position') ||
            target.getAttribute('data-position') ||
            undefined) as TooltipPosition | undefined;
          const arrow = target.hasAttribute('data-tooltip-arrow');
          const variant = (target.getAttribute('data-tooltip-variant') as any) || 'dark';
          const followAttr = target.getAttribute('data-tooltip-follow');
          const followCursor =
            followAttr === 'true' ? true : followAttr === 'false' ? false : undefined;
          this.show(target, { text, position, arrow, variant, followCursor });
        }
      },
      { capture: true, signal },
    );

    window.addEventListener(
      'focusout',
      () => {
        this.hideAfterUpdate();
      },
      { capture: true, signal },
    );
  }

  destroyGlobal() {
    this.targetRevision++;
    this.hide(true);
    this.globalController?.abort();
    this.globalController = null;
    this.clearClickSuppression?.();
    this.globalObserver?.disconnect();
    this.globalObserver = null;
    this.globalInitialized = false;
    this.activeGlobalTarget = null;
    this.clickSuppressedTarget = null;
    this.currentTarget = null;
    this.tooltipEl = null;
    this.detachListeners();
  }

  resetForTesting() {
    this.destroyGlobal();
  }
}

export const tooltipManager = new TooltipManager();
