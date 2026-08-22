import {
  Injectable,
  signal,
} from '@angular/core';

import {
  Video,
} from '../models/video';

@Injectable({
  providedIn: 'root',
})
export class VideoStateService {

  private readonly selectedVideoSignal =
    signal<Video | null>(null);

  readonly selectedVideo =
    this.selectedVideoSignal
      .asReadonly();

  private readonly currentFolderSignal =
    signal<string | null>(null);

  readonly currentFolder =
    this.currentFolderSignal
      .asReadonly();

  setSelectedVideo(
    video: Video
  ): void {

    this.selectedVideoSignal
      .set(video);
  }

  clearSelectedVideo(): void {

    this.selectedVideoSignal
      .set(null);
  }

  setCurrentFolder(
    folderName: string
  ): void {

    this.currentFolderSignal
      .set(folderName);
  }

  clearCurrentFolder(): void {

    this.currentFolderSignal
      .set(null);
  }
}