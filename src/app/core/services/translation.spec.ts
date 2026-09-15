import { TestBed } from '@angular/core/testing';
import { TranslationService, SUPPORTED_LANGUAGES, SupportedLanguage } from './translation';

describe('TranslationService', () => {
  let service: TranslationService;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [TranslationService]
    });
    service = TestBed.inject(TranslationService);
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('should initialize with 18 supported languages', () => {
    expect(SUPPORTED_LANGUAGES.length).toBe(18);
    const codes = SUPPORTED_LANGUAGES.map(l => l.code);
    expect(codes).toContain('en');
    expect(codes).toContain('hi');
    expect(codes).toContain('pa');
    expect(codes).toContain('bn');
    expect(codes).toContain('te');
    expect(codes).toContain('ta');
    expect(codes).toContain('mr');
    expect(codes).toContain('gu');
    expect(codes).toContain('kn');
    expect(codes).toContain('ml');
    expect(codes).toContain('es');
    expect(codes).toContain('fr');
    expect(codes).toContain('de');
    expect(codes).toContain('ja');
    expect(codes).toContain('ar');
    expect(codes).toContain('ru');
    expect(codes).toContain('zh');
    expect(codes).toContain('pt');
  });

  it('should default to English when no stored language', () => {
    expect(service.currentLanguage()).toBe('en');
    expect(service.isRTL()).toBe(false);
  });

  it('should translate keys correctly in English', () => {
    expect(service.translate('common.cancel')).toBe('Cancel');
    expect(service.translate('library.allVideos')).toBe('All Videos');
    expect(service.translate('theme.title')).toBe('App Theme');
    expect(service.translate('player.speed')).toBe('Playback Speed');
    expect(service.translate('vault.title')).toBe('Private Vault');
    expect(service.translate('recycleBin.title')).toBe('Recycle Bin');
    expect(service.translate('modals.storageTitle')).toBe('Storage & Permissions');
  });

  it('should switch to Hindi and translate all feature namespaces', () => {
    service.setLanguage('hi');
    expect(service.currentLanguage()).toBe('hi');
    expect(service.isRTL()).toBe(false);
    expect(localStorage.getItem('vidora_user_language')).toBe('hi');

    expect(service.translate('common.cancel')).toBe('रद्द करें');
    expect(service.translate('library.allVideos')).toBe('सभी वीडियो');
    expect(service.translate('theme.title')).toBe('ऐप थीम');
    expect(service.translate('theme.appearanceMode')).toBe('दिखने का मोड');
    expect(service.translate('player.speed')).toBe('प्लेबैक गति');
    expect(service.translate('vault.title')).toBe('प्राइवेट वॉल्ट');
    expect(service.translate('vault.emptyTitle')).toBe('वॉल्ट खाली है');
    expect(service.translate('recycleBin.title')).toBe('रीसायकल बिन');
    expect(service.translate('recycleBin.empty')).toBe('रीसायकल बिन खाली है');
    expect(service.translate('modals.storageTitle')).toBe('स्टोरेज और अनुमतियां');
  });

  it('should switch to Spanish and translate accurately', () => {
    service.setLanguage('es');
    expect(service.currentLanguage()).toBe('es');
    expect(service.translate('common.cancel')).toBe('Cancelar');
    expect(service.translate('library.allVideos')).toBe('Todos los videos');
    expect(service.translate('theme.title')).toBe('Tema de la aplicación');
    expect(service.translate('player.speed')).toBe('Velocidad de reproducción');
    expect(service.translate('vault.title')).toBe('Bóveda privada');
    expect(service.translate('recycleBin.title')).toBe('Papelera de reciclaje');
    expect(service.translate('modals.storageTitle')).toBe('Almacenamiento y permisos');
  });

  it('should switch to Arabic and activate RTL mode', () => {
    service.setLanguage('ar');
    expect(service.currentLanguage()).toBe('ar');
    expect(service.isRTL()).toBe(true);
    expect(document.documentElement.getAttribute('dir')).toBe('rtl');
    expect(document.documentElement.getAttribute('lang')).toBe('ar');

    expect(service.translate('common.cancel')).toBe('إلغاء');
    expect(service.translate('library.allVideos')).toBe('جميع مقاطع الفيديو');
    expect(service.translate('theme.title')).toBe('مظهر التطبيق');
    expect(service.translate('vault.title')).toBe('الخزنة الخاصة');
    expect(service.translate('recycleBin.title')).toBe('سلة المحذوفات');
  });

  it('should switch back to English and reset LTR mode', () => {
    service.setLanguage('ar');
    expect(service.isRTL()).toBe(true);

    service.setLanguage('en');
    expect(service.currentLanguage()).toBe('en');
    expect(service.isRTL()).toBe(false);
    expect(document.documentElement.getAttribute('dir')).toBe('ltr');
    expect(document.documentElement.getAttribute('lang')).toBe('en');
    expect(service.translate('common.cancel')).toBe('Cancel');
  });

  it('should have complete translations for all 18 languages without errors', () => {
    const testKeys = [
      'common.cancel',
      'common.save',
      'common.done',
      'library.allVideos',
      'theme.title',
      'player.speed',
      'vault.title',
      'recycleBin.title',
      'modals.storageTitle'
    ];

    for (const lang of SUPPORTED_LANGUAGES) {
      service.setLanguage(lang.code);
      for (const key of testKeys) {
        const translated = service.translate(key);
        expect(translated).toBeTruthy();
        expect(translated.length).toBeGreaterThan(0);
      }
    }
  });

  it('should fall back to default text when key is not found', () => {
    expect(service.translate('non.existent.key', 'Fallback Text')).toBe('Fallback Text');
  });
});
