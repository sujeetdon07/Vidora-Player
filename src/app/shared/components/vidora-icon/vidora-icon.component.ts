import {
  Component,
  ChangeDetectionStrategy,
  input,
  computed,
  inject
} from '@angular/core';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { VIDORA_ICON_REGISTRY, ICON_ALIASES } from './icon-registry';

@Component({
  selector: 'vidora-icon',
  standalone: true,
  template: `
    <svg
      xmlns="http://www.w3.org/2000/svg"
      [attr.viewBox]="iconData().viewBox"
      [style.width]="computedSize()"
      [style.height]="computedSize()"
      [style.color]="color() || null"
      fill="currentColor"
      focusable="false"
      aria-hidden="true"
      class="vidora-icon-svg"
      [innerHTML]="sanitizedContent()"
    ></svg>
  `,
  styles: [`
    :host {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      vertical-align: middle;
      line-height: 1;
      flex-shrink: 0;
      color: inherit;
      pointer-events: none;
    }

    svg {
      display: block;
      width: 100%;
      height: 100%;
      fill: currentColor;
      transition: transform 0.12s ease, opacity 0.12s ease;
    }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VidoraIconComponent {
  private readonly sanitizer = inject(DomSanitizer);

  readonly name = input.required<string>();
  readonly size = input<number | string>();
  readonly color = input<string>();
  readonly strokeWidth = input<number | string>();

  readonly iconData = computed(() => {
    const raw = this.name()?.trim() || '';
    const resolved = ICON_ALIASES[raw] || raw;
    return VIDORA_ICON_REGISTRY[resolved] || VIDORA_ICON_REGISTRY['help'] || {
      viewBox: '0 -960 960 960',
      content: ''
    };
  });

  readonly computedSize = computed(() => {
    const s = this.size();
    if (s === undefined || s === null || s === '') {
      return '1em';
    }
    return typeof s === 'number' ? `${s}px` : (s.endsWith('px') || s.endsWith('rem') || s.endsWith('em') || s.endsWith('%') ? s : `${s}px`);
  });

  readonly sanitizedContent = computed<SafeHtml>(() => {
    return this.sanitizer.bypassSecurityTrustHtml(this.iconData().content);
  });
}
