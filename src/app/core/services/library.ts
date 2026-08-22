import {
  Injectable,
  signal,
} from '@angular/core';

import {
  Capacitor,
  registerPlugin,
} from '@capacitor/core';

import { Video } from '../models/video';

interface NativeVideo {
  id: string;
  name: string;
  uri: string;
  duration?: number;
  size?: number;
  width?: number;
  height?: number;
  mimeType?: string;
  path?: string;
  category?: string;
  folderName?: string;
  folderPath?: string;
}

interface VideoScannerPlugin {
  scanVideos(): Promise<{
    videos: NativeVideo[];
    count: number;
  }>;
}

const VideoScanner =
  registerPlugin<VideoScannerPlugin>(
    'VideoScanner'
  );

const LIBRARY_STORAGE_KEY =
  'chaupal-video-library';

@Injectable({
  providedIn: 'root',
})
export class LibraryService {

  private readonly videos =
    signal<Video[]>(
      this.loadFromStorage()
    );

  readonly libraryVideos =
    this.videos.asReadonly();

  readonly isScanning =
    signal(false);

  constructor() {
    this.persist();
    // Run background thumbnail generator for scanned videos
    setTimeout(() => void this.generateThumbnailsForMissing(), 2000);
  }

  private getMockVideos(): Video[] {
    return [
      {
        id: 'web-1',
        title: 'Big Buck Bunny (Animation)',
        src: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4',
        thumbnail: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/images/BigBuckBunny.jpg',
        duration: 596, // 9:56
        size: 158008300,
        width: 1280,
        height: 720,
        mimeType: 'video/mp4',
        folderName: 'Movies',
        folderPath: '/Movies',
        category: 'Movies'
      },
      {
        id: 'web-2',
        title: 'Sintel (Fantasy Drama)',
        src: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4',
        thumbnail: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/images/Sintel.jpg',
        duration: 888, // 14:48
        size: 243200000,
        width: 1280,
        height: 720,
        mimeType: 'video/mp4',
        folderName: 'Movies',
        folderPath: '/Movies',
        category: 'Movies'
      },
      {
        id: 'web-3',
        title: 'Tears of Steel (Sci-Fi CGI)',
        src: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/TearsOfSteel.mp4',
        thumbnail: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/images/TearsOfSteel.jpg',
        duration: 734, // 12:14
        size: 198000000,
        width: 1280,
        height: 720,
        mimeType: 'video/mp4',
        folderName: 'Movies',
        folderPath: '/Movies',
        category: 'Movies'
      },
      {
        id: 'web-4',
        title: "Elephant's Dream",
        src: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ElephantsDream.mp4',
        thumbnail: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/images/ElephantsDream.jpg',
        duration: 653, // 10:53
        size: 184000000,
        width: 1280,
        height: 720,
        mimeType: 'video/mp4',
        folderName: 'Movies',
        folderPath: '/Movies',
        category: 'Movies'
      },
      {
        id: 'web-5',
        title: 'For Bigger Blazes (Action Demo)',
        src: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4',
        thumbnail: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/images/ForBiggerBlazes.jpg',
        duration: 15,
        size: 4200000,
        width: 1280,
        height: 720,
        mimeType: 'video/mp4',
        folderName: 'Downloads',
        folderPath: '/Downloads',
        category: 'Downloads'
      },
      {
        id: 'web-6',
        title: 'For Bigger Escapes',
        src: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4',
        thumbnail: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/images/ForBiggerEscapes.jpg',
        duration: 15,
        size: 4400000,
        width: 1280,
        height: 720,
        mimeType: 'video/mp4',
        folderName: 'Downloads',
        folderPath: '/Downloads',
        category: 'Downloads'
      },
      {
        id: 'web-7',
        title: 'Subaru WRX STI Drift',
        src: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/SubaruOutback.mp4',
        thumbnail: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/images/SubaruOutback.jpg',
        duration: 10,
        size: 3200000,
        width: 1280,
        height: 720,
        mimeType: 'video/mp4',
        folderName: 'Camera',
        folderPath: '/DCIM/Camera',
        category: 'Camera'
      },
      {
        id: 'web-8',
        title: 'WhatsApp Viral Clip',
        src: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/WeAreGoingOnBullrun.mp4',
        thumbnail: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/images/WeAreGoingOnBullrun.jpg',
        duration: 47,
        size: 12500000,
        width: 1280,
        height: 720,
        mimeType: 'video/mp4',
        folderName: 'WhatsApp',
        folderPath: '/WhatsApp/Media/WhatsApp Video',
        category: 'WhatsApp'
      },
      {
        id: 'web-9',
        title: 'Telegram Daily Video',
        src: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/WhatCarCanYouGetForAGrand.mp4',
        thumbnail: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/images/WhatCarCanYouGetForAGrand.jpg',
        duration: 30,
        size: 8500000,
        width: 1280,
        height: 720,
        mimeType: 'video/mp4',
        folderName: 'Telegram',
        folderPath: '/Telegram/Telegram Video',
        category: 'Telegram'
      }
    ];
  }

  async scanDeviceVideos(): Promise<Video[]> {
    if (this.isScanning()) {
      return this.videos();
    }

    this.isScanning.set(true);

    // If we are on web, load mock videos immediately
    if (Capacitor.getPlatform() === 'web') {
      try {
        await new Promise(resolve => setTimeout(resolve, 800)); // Short loading state simulation
        const mockVideos = this.getMockVideos();
        this.videos.set(mockVideos);
        this.persist();
        setTimeout(() => void this.generateThumbnailsForMissing(), 100);
        return mockVideos;
      } finally {
        this.isScanning.set(false);
      }
    }

    try {
      const result =
        await VideoScanner.scanVideos();

      console.log(
        'LibraryService: Native scanner result:',
        result
      );

      if (!result?.videos?.length) {
        console.log(
          'LibraryService: No videos found.'
        );

        this.videos.set([]);
        this.persist();

        return [];
      }

      const videos: Video[] =
        result.videos
          .filter(
            nativeVideo =>
              !!nativeVideo?.uri
          )
          .map(
            nativeVideo => {

              const folderName =
                nativeVideo.folderName ||
                this.extractFolderName(
                  nativeVideo.folderPath ||
                  nativeVideo.path ||
                  ''
                );

              return {
                id:
                  `device-${nativeVideo.id}`,

                title:
                  nativeVideo.name ||
                  'Untitled video',

                src:
                  Capacitor.convertFileSrc(
                    nativeVideo.uri
                  ),
                nativeUri:
                  nativeVideo.uri,

                // Native MediaStore duration is in milliseconds; convert to seconds.
                duration:
                  nativeVideo.duration ? nativeVideo.duration / 1000 : undefined,

                size:
                  nativeVideo.size,

                width:
                  nativeVideo.width,

                height:
                  nativeVideo.height,

                mimeType:
                  nativeVideo.mimeType,

                category:
                  nativeVideo.category ||
                  'Other',

                folderName:
                  folderName ||
                  'Other',

                folderPath:
                  nativeVideo.folderPath ||
                  nativeVideo.path ||
                  '',
              };
            }
          );

      this.videos.set(videos);
      this.persist();
      setTimeout(() => void this.generateThumbnailsForMissing(), 100);

      console.log(
        `LibraryService: Loaded ${videos.length} videos.`
      );

      return videos;

    } catch (error) {

      console.error(
        'LibraryService: Failed to scan device videos:',
        error
      );
      
      // Fallback to mock videos even on native if the scanner fails (e.g. permission denied)
      const mockVideos = this.getMockVideos();
      this.videos.set(mockVideos);
      this.persist();
      setTimeout(() => void this.generateThumbnailsForMissing(), 100);
      return mockVideos;

    } finally {

      this.isScanning.set(false);
    }
  }

  addVideo(video: Video): void {
    if (!video?.src) {
      console.error(
        'LibraryService: Cannot add video without a source.',
        video
      );

      return;
    }

    const exists =
      this.videos().some(
        existingVideo =>
          existingVideo.id === video.id
      );

    if (exists) {
      return;
    }

    this.videos.update(
      currentVideos => [
        ...currentVideos,
        video,
      ]
    );

    this.persist();
  }

  addVideos(videos: Video[]): void {
    if (!videos?.length) {
      return;
    }

    let changed = false;

    this.videos.update(
      currentVideos => {

        const existingIds =
          new Set(
            currentVideos.map(
              video => video.id
            )
          );

        const newVideos =
          videos.filter(
            video => {

              if (
                !video?.src ||
                existingIds.has(video.id)
              ) {
                return false;
              }

              existingIds.add(video.id);

              return true;
            }
          );

        if (newVideos.length) {
          changed = true;
        }

        return [
          ...currentVideos,
          ...newVideos,
        ];
      }
    );

    if (changed) {
      this.persist();
    }
  }

  removeVideo(id: string): void {
    this.videos.update(
      currentVideos =>
        currentVideos.filter(
          video =>
            video.id !== id
        )
    );

    this.persist();
  }

  clearLibrary(): void {
    this.videos.set([]);
    this.persist();
  }

  getVideos(): Video[] {
    return this.videos();
  }

  getVideo(
    id: string
  ): Video | undefined {

    return this.videos().find(
      video =>
        video.id === id
    );
  }

  hasVideo(id: string): boolean {
    return this.videos().some(
      video =>
        video.id === id
    );
  }

  getVideosByCategory(
    category: string
  ): Video[] {

    if (!category) {
      return [];
    }

    return this.videos().filter(
      video =>
        video.category === category
    );
  }

  getVideosByFolder(
    folderName: string
  ): Video[] {

    if (!folderName) {
      return [];
    }

    return this.videos().filter(
      video =>
        (
          video.folderName ||
          'Other'
        ) === folderName
    );
  }

  searchVideos(
    query: string
  ): Video[] {

    const normalizedQuery =
      query
        .trim()
        .toLowerCase();

    if (!normalizedQuery) {
      return this.videos();
    }

    return this.videos().filter(
      video =>
        video.title
          .toLowerCase()
          .includes(
            normalizedQuery
          )
    );
  }

  getFolderNames(): string[] {

    const folders =
      new Set<string>();

    for (
      const video of this.videos()
    ) {

      folders.add(
        video.folderName ||
        'Other'
      );
    }

    return Array.from(
      folders
    ).sort(
      (a, b) =>
        a.localeCompare(b)
    );
  }

  getFolderCount(
    folderName: string
  ): number {

    return this.getVideosByFolder(
      folderName
    ).length;
  }

  private persist(): void {

    try {

      if (
        typeof localStorage ===
        'undefined'
      ) {
        return;
      }

      localStorage.setItem(
        LIBRARY_STORAGE_KEY,
        JSON.stringify(
          this.videos()
        )
      );

    } catch (error) {

      console.warn(
        'LibraryService: Failed to save library.',
        error
      );
    }
  }

  private async generateThumbnailsForMissing(): Promise<void> {
    const list = this.videos();
    const missing = list.filter(v => !v.thumbnail && v.src);
    if (!missing.length) return;

    console.log(`LibraryService: Auto-generating thumbnails for ${missing.length} videos...`);

    for (const video of missing) {
      try {
        const thumb = await this.extractVideoThumbnailFrame(video.src);
        if (thumb) {
          this.videos.update(current =>
            current.map(v => v.id === video.id ? { ...v, thumbnail: thumb } : v)
          );
          this.persist();
        }
      } catch (e) {
        console.warn(`LibraryService: Thumbnail generation failed for ${video.title}`, e);
      }
    }
  }

  private extractVideoThumbnailFrame(src: string): Promise<string> {
    return new Promise((resolve) => {
      const video = document.createElement('video');
      video.src = src;
      video.crossOrigin = 'anonymous';
      video.muted = true;
      video.playsInline = true;
      
      // Force Android WebView to decode video by appending to DOM tree
      video.style.position = 'fixed';
      video.style.top = '-9999px';
      video.style.left = '-9999px';
      video.style.width = '10px';
      video.style.height = '10px';
      video.style.visibility = 'hidden';
      document.body.appendChild(video);

      video.currentTime = 1; // Seek to 1s to skip start black frames

      let resolved = false;

      const finish = () => {
        if (resolved) return;
        resolved = true;
        try {
          const canvas = document.createElement('canvas');
          canvas.width = video.videoWidth || 320;
          canvas.height = video.videoHeight || 180;
          const ctx = canvas.getContext('2d');
          if (ctx && canvas.width > 0 && canvas.height > 0) {
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            const dataUrl = canvas.toDataURL('image/jpeg', 0.7);
            resolve(dataUrl);
          } else {
            resolve('');
          }
        } catch (e) {
          resolve('');
        }
        video.src = '';
        try {
          video.load();
        } catch (e) {}
        video.remove(); // Clean up from DOM tree
      };

      video.addEventListener('seeked', finish);
      video.addEventListener('loadeddata', () => {
        video.currentTime = 1;
      });

      // Timeout safety (3 seconds max)
      setTimeout(() => {
        if (!resolved) {
          finish();
        }
      }, 3000);
    });
  }

  private loadFromStorage(): Video[] {

    try {

      if (
        typeof localStorage ===
        'undefined'
      ) {
        return [];
      }

      const stored =
        localStorage.getItem(
          LIBRARY_STORAGE_KEY
        );

      if (!stored) {
        return [];
      }

      const parsed =
        JSON.parse(stored);

      if (!Array.isArray(parsed)) {
        return [];
      }

      return parsed.filter(
        (video: Video) =>
          !!video?.id &&
          !!video?.title &&
          !!video?.src
      );

    } catch (error) {

      console.warn(
        'LibraryService: Failed to load saved library.',
        error
      );

      return [];
    }
  }

  private extractFolderName(
    path: string
  ): string {

    if (!path) {
      return 'Other';
    }

    const cleanPath =
      path
        .replace(/\\/g, '/')
        .replace(/\/+$/, '');

    const parts =
      cleanPath.split('/');

    return (
      parts[parts.length - 1] ||
      'Other'
    );
  }
}