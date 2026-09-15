import { Video } from '../models/video';

export type FolderUiItem =
  | { readonly isAd: false; readonly video: Video }
  | { readonly isAd: true; readonly slotId: string; readonly index: number };

/**
 * Inserts AdMob Native Ad slots into video lists according to layout mode:
 *
 * List Mode:
 * - If 1 to 3 videos: All videos followed by 1 native ad at the end.
 * - If > 3 videos: 1 native ad after first 3 videos, then every 8 videos, and 1 at the end.
 *
 * Grid Mode:
 * - If 1 to 4 videos: All videos followed by 1 native ad at the end.
 * - If > 4 videos: 1 native ad after first 4 videos, then every 8 videos, and 1 at the end.
 */
export function insertFolderNativeAds(
  videos: Video[],
  folderKey: string,
  isGrid: boolean = false
): FolderUiItem[] {
  if (!videos || videos.length === 0) {
    return [];
  }

  const safeKey = (folderKey || 'folder').replace(/[^a-zA-Z0-9_-]/g, '_');
  const result: FolderUiItem[] = [];
  const total = videos.length;
  const initialThreshold = isGrid ? 4 : 3;

  if (total <= initialThreshold) {
    for (let i = 0; i < total; i++) {
      result.push({ isAd: false, video: videos[i] });
    }
    result.push({
      isAd: true,
      slotId: `folder_${safeKey}_${isGrid ? 'grid' : 'list'}_end`,
      index: total,
    });
    return result;
  }

  let adCount = 0;
  for (let i = 0; i < total; i++) {
    result.push({ isAd: false, video: videos[i] });

    // After initialThreshold videos, insert first ad
    if (i + 1 === initialThreshold) {
      result.push({
        isAd: true,
        slotId: `folder_${safeKey}_${isGrid ? 'grid' : 'list'}_ad_${adCount++}`,
        index: i,
      });
    } else if (i + 1 > initialThreshold && (i + 1 - initialThreshold) % 8 === 0) {
      // After every 8 subsequent videos, insert another ad
      result.push({
        isAd: true,
        slotId: `folder_${safeKey}_${isGrid ? 'grid' : 'list'}_ad_${adCount++}`,
        index: i,
      });
    }
  }

  // Always ensure a native ad at the very end if the last item is not an ad
  const lastItem = result[result.length - 1];
  if (!lastItem || !lastItem.isAd) {
    result.push({
      isAd: true,
      slotId: `folder_${safeKey}_${isGrid ? 'grid' : 'list'}_end`,
      index: total,
    });
  }

  return result;
}
