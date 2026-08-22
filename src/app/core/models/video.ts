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
   * Native MediaStore folder path.
   */
  folderPath?: string;

  /**
   * Display name of the folder.
   * Example: Camera, Download, Game of Thrones
   */
  folderName?: string;

  /**
   * Broad category.
   * Example: Camera, Downloads, WhatsApp, Movies
   */
  category?: string;
}