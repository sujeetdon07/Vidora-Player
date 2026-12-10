import { describe, it, expect, beforeEach, beforeAll } from 'vitest';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { Home } from './home';
import { SortLayoutService } from '../../core/services/sort-layout';
import { VideoScanner } from '../../core/services/library';

describe('Home', () => {
  let component: Home;
  let fixture: ComponentFixture<Home>;
  let sortLayout: SortLayoutService;

  beforeAll(() => {
    (VideoScanner as any).addListener = () => Promise.resolve({ remove: () => {} });
    (VideoScanner as any).scanVideos = () => Promise.resolve({ videos: [] });
    (VideoScanner as any).getVideoThumbnail = () => Promise.resolve({ thumbnail: '' });
  });

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [Home],
      providers: [provideRouter([])],
    }).compileComponents();

    sortLayout = TestBed.inject(SortLayoutService);
    fixture = TestBed.createComponent(Home);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should always maintain folders in alphabetical order A-Z regardless of SortLayoutService changes', () => {
    // Check initial alphabetical order
    const initialFolders = component.folders().map(f => f.name);
    for (let i = 1; i < initialFolders.length; i++) {
      expect(initialFolders[i - 1].localeCompare(initialFolders[i], undefined, { sensitivity: 'base' })).toBeLessThanOrEqual(0);
    }

    // Change library sort to size descending
    sortLayout.setSortBy('size');
    sortLayout.setSortDirection('desc');
    fixture.detectChanges();

    const afterSizeSort = component.folders().map(f => f.name);
    expect(afterSizeSort).toEqual(initialFolders);

    // Change library sort to date ascending
    sortLayout.setSortBy('date');
    sortLayout.setSortDirection('asc');
    fixture.detectChanges();

    const afterDateSort = component.folders().map(f => f.name);
    expect(afterDateSort).toEqual(initialFolders);
  });

  it('should close subpage instead of closing whole settings drawer when header close is clicked on a subpage', () => {
    component.openSettings();
    expect(component.settingsActive()).toBe(true);

    component.openSettingModal('about');
    expect(component.activeSettingModal()).toBe('about');

    // Clicking close button in header on a subpage should close only the subpage (back to settings)
    component.onSettingsHeaderClose();
    expect(component.activeSettingModal()).toBeNull();
    expect(component.settingsActive()).toBe(true);

    // Clicking close button in header on root settings closes the settings drawer
    component.onSettingsHeaderClose();
    expect(component.settingsActive()).toBe(false);
  });

  it('should save and restore settings scroll position when opening and closing subpages', async () => {
    component.openSettings();
    fixture.detectChanges();

    const scrollEl = component.settingsScrollContent?.nativeElement;
    expect(scrollEl).toBeTruthy();

    let scrollVal = 420;
    Object.defineProperty(scrollEl!, 'scrollTop', {
      get: () => scrollVal,
      set: (v) => { scrollVal = v; },
      configurable: true,
    });

    // Open subpage: should record 420 as saved scroll
    component.openSettingModal('terms');
    expect(component.activeSettingModal()).toBe('terms');
    expect((component as any).savedSettingsScrollTop).toBe(420);

    // Simulate drawer scroll changed while modal open or closing
    scrollVal = 0;

    // Close subpage: should restore scroll position back to 420
    component.closeSettingModal();
    expect(component.activeSettingModal()).toBeNull();

    await new Promise(r => setTimeout(r, 10));
    expect(scrollVal).toBe(420);
  });

  it('should list all 18 supported languages with flags and initialize properly', () => {
    expect(component.appLanguages.length).toBe(18);
    const hindi = component.appLanguages.find(l => l.code === 'hi');
    expect(hindi).toBeTruthy();
    expect(hindi?.flag).toBe('🇮🇳');
    expect(hindi?.nativeName).toBe('हिन्दी');

    const spanish = component.appLanguages.find(l => l.code === 'es');
    expect(spanish).toBeTruthy();
    expect(spanish?.flag).toBe('🇪🇸');
    expect(spanish?.nativeName).toBe('Español');
  });

  it('should switch language to Hindi, translate UI keys dynamically, and persist to localStorage', () => {
    // Open language modal
    component.openSettingModal('language');
    expect(component.activeSettingModal()).toBe('language');

    // Select Hindi
    component.selectLanguage('hi');
    expect(component.selectedLanguageCode()).toBe('hi');
    expect(component.translationService.currentLanguage()).toBe('hi');

    // Confirm selection
    component.confirmLanguage();
    expect(component.activeSettingModal()).toBeNull();

    // Verify localStorage persistence
    expect(localStorage.getItem('vidora_user_language')).toBe('hi');

    // Verify translation of UI strings in component
    expect(component.t('settings.title')).toBe('सेटिंग्स');
    expect(component.t('settings.language')).toBe('ऐप भाषा');
    expect(component.t('settings.playerPrefs')).toBe('प्लेयर प्राथमिकताएं');
    expect(component.t('header.title')).toBe('विडोरा प्लेयर');
    expect(component.t('common.done')).toBe('पूर्ण');
    expect(component.t('common.cancel')).toBe('रद्द करें');
    expect(component.currentLanguageLabel()).toContain('HI');
    expect(component.currentLanguageLabel()).toContain('हिन्दी');
  });

  it('should switch language to Spanish and translate UI keys', () => {
    component.selectLanguage('es');
    component.confirmLanguage();

    expect(component.translationService.currentLanguage()).toBe('es');
    expect(localStorage.getItem('vidora_user_language')).toBe('es');

    expect(component.t('settings.title')).toBe('Ajustes');
    expect(component.t('settings.language')).toBe('Idioma de la app');
    expect(component.t('common.done')).toBe('Hecho');
    expect(component.t('common.cancel')).toBe('Cancelar');
    expect(component.currentLanguageLabel()).toContain('ES');
  });

  it('should switch back to English seamlessly', () => {
    component.selectLanguage('en');
    component.confirmLanguage();

    expect(component.translationService.currentLanguage()).toBe('en');
    expect(localStorage.getItem('vidora_user_language')).toBe('en');

    expect(component.t('settings.title')).toBe('Settings');
    expect(component.t('settings.language')).toBe('App Language');
    expect(component.t('common.done')).toBe('Done');
    expect(component.t('common.cancel')).toBe('Cancel');
  });

  it('should synchronize About page version and build details with AppInfoService', () => {
    expect(component.appInfoService).toBeTruthy();
    expect(component.appInfoService.version()).toBe('1.2.3');
    expect(String(component.appInfoService.buildNumber())).toBe('1023');
    expect(component.appInfoService.appName()).toBe('VidoVista');
    expect(component.appInfoService.packageName()).toBe('com.vidora.player');
  });
});
