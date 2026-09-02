import { TestBed } from '@angular/core/testing';
import { LibraryService } from './library';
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
});
