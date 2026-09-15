export interface Video {
  id: string;
  title: string;
  src: string;
  nativeUri?: string;

  thumbnail?: string;

  duration?: number;
  size?: number;
  width?: number;
  height?: number;

  mimeType?: string;

  /**
   * Native MediaStore file path.
   */
  filePath?: string;

  /**
   * Native MediaStore folder path.
   */
  folderPath?: string;

  /**
   * Display name of the folder.
   * Example: Camera, Download, Movies
   */
  folderName?: string;

  /**
   * Broad category.
   * Example: Camera, Downloads, WhatsApp, Movies
   */
  category?: string;

  dateModified?: number;
  dateAdded?: number;

  mediaInfo?: MediaInfo;
}

export interface AudioTrackInfo {
  index: number;
  groupIndex?: number;
  trackIndex?: number;
  name: string;
  language?: string;
  channels?: number;
  channelsLabel?: string;
  sampleRate?: number;
  sampleRateLabel?: string;
  codec?: string;
  bitrate?: number;
  isSelected: boolean;
  isDefault?: boolean;
}

export interface SubtitleTrackInfo {
  index: number;
  groupIndex?: number;
  trackIndex?: number;
  name: string;
  language?: string;
  format?: string;
  isEmbedded: boolean;
  isSelected: boolean;
}

export interface ColorAndHdrInfo {
  isHdr: boolean;
  hdrType: string;
  colorSpace?: string;
  colorRange?: string;
  colorTransfer?: string;
  bitDepth?: number;
}

export interface MediaInfo {
  container: string;
  videoCodec: string;
  audioCodec: string;
  channels?: number;
  channelsLabel?: string;
  sampleRate?: number;
  sampleRateLabel?: string;
  width: number;
  height: number;
  resolutionLabel: string;
  aspectRatio: string;
  frameRate: number;
  frameRateLabel: string;
  bitrate: number;
  bitrateLabel: string;
  duration: number;
  durationFormatted: string;
  fileSize: number;
  fileSizeFormatted: string;
  filePath?: string;
  decoder: string;
  decoderMode?: string;
  hdr: ColorAndHdrInfo;
  audioTracks: AudioTrackInfo[];
  subtitleTracks: SubtitleTrackInfo[];
}