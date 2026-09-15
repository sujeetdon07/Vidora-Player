import { TestBed } from '@angular/core/testing';
import { LibraryService, normalizeFolderName } from './library';
import { Video } from '../models/video';

describe('LibraryService', () => {
  let service: LibraryService;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(LibraryService);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  it('should initialize libraryVideos signal', () => {
    expect(service.libraryVideos).toBeDefined();
    expect(Array.isArray(service.libraryVideos())).toBe(true);
  });

  it('should initialize isScanning signal to false', () => {
    expect(service.isScanning()).toBe(false);
  });

  it('should scan and load videos on web platform', async () => {
    const videos = await service.scanDeviceVideos();
    expect(Array.isArray(videos)).toBe(true);
  });

  it('should search videos by query', async () => {
    await service.scanDeviceVideos();
    const results = service.searchVideos('Bunny');
    expect(Array.isArray(results)).toBe(true);
  });

  it('should filter videos by folder name', async () => {
    await service.scanDeviceVideos();
    const folderVideos = service.getVideosByFolder('Movies');
    expect(Array.isArray(folderVideos)).toBe(true);
  });

  it('should get video by id and check presence', async () => {
    const videos = await service.scanDeviceVideos();
    if (videos.length > 0) {
      const first = videos[0]!;
      expect(service.getVideo(first.id)).toBeDefined();
      expect(service.hasVideo(first.id)).toBe(true);
    } else {
      expect(service.getVideo('non-existent')).toBeUndefined();
      expect(service.hasVideo('non-existent')).toBe(false);
    }
  });

  describe('WhatsApp and WhatsApp Business Detection', () => {
    it('should detect Android 11+ scoped storage WhatsApp Business path as WhatsApp Business', () => {
      const path = 'Android/media/com.whatsapp.w4b/WhatsApp Business/Media/WhatsApp Business Video';
      const folder = normalizeFolderName('WhatsApp Business Video', path);
      expect(folder).toBe('WhatsApp Business');
    });

    it('should detect WhatsApp Business path even if folderName is missing', () => {
      const path = '/storage/emulated/0/Android/media/com.whatsapp.w4b/WhatsApp Business/Media/WhatsApp Business Video/video.mp4';
      const folder = normalizeFolderName('', path);
      expect(folder).toBe('WhatsApp Business');
    });

    it('should detect legacy WhatsApp Business path as WhatsApp Business', () => {
      const path = '/storage/emulated/0/WhatsApp Business/Media/WhatsApp Business Video/video.mp4';
      const folder = normalizeFolderName('WhatsApp Business Video', path);
      expect(folder).toBe('WhatsApp Business');
    });

    it('should detect Android 11+ scoped storage WhatsApp path as WhatsApp', () => {
      const path = 'Android/media/com.whatsapp/WhatsApp/Media/WhatsApp Video';
      const folder = normalizeFolderName('WhatsApp Video', path);
      expect(folder).toBe('WhatsApp');
    });

    it('should detect WhatsApp path even if folderName is missing', () => {
      const path = '/storage/emulated/0/Android/media/com.whatsapp/WhatsApp/Media/WhatsApp Video/VID_2023.mp4';
      const folder = normalizeFolderName('', path);
      expect(folder).toBe('WhatsApp');
    });

    it('should detect legacy WhatsApp path as WhatsApp', () => {
      const path = '/storage/emulated/0/WhatsApp/Media/WhatsApp Video/video.mp4';
      const folder = normalizeFolderName('WhatsApp Video', path);
      expect(folder).toBe('WhatsApp');
    });

    it('should NOT merge WhatsApp Business into WhatsApp', () => {
      const businessPath = 'Android/media/com.whatsapp.w4b/WhatsApp Business/Media/WhatsApp Business Video';
      const waPath = 'Android/media/com.whatsapp/WhatsApp/Media/WhatsApp Video';

      const businessFolder = normalizeFolderName('WhatsApp Business Video', businessPath);
      const waFolder = normalizeFolderName('WhatsApp Video', waPath);

      expect(businessFolder).toBe('WhatsApp Business');
      expect(waFolder).toBe('WhatsApp');
      expect(businessFolder).not.toBe(waFolder);
    });

    it('should preserve standard folders like Camera, Downloads, Movies', () => {
      expect(normalizeFolderName('Camera', '/DCIM/Camera')).toBe('Camera');
      expect(normalizeFolderName('Downloads', '/Download')).toBe('Downloads');
      expect(normalizeFolderName('Movies', '/Movies')).toBe('Movies');
    });
  });
});
