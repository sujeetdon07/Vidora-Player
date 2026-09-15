import { Injectable, inject } from '@angular/core';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { App } from '@capacitor/app';
import { AppInfoService } from './app-info';

export interface FeedbackPluginInterface {
  submitFeedback(options: {
    rating: string;
    category: string;
    comment: string;
    appVersion?: string;
  }): Promise<{ success: boolean; id: string }>;
}

export const FeedbackPlugin = registerPlugin<FeedbackPluginInterface>('FeedbackPlugin');

export interface SubmitFeedbackPayload {
  rating: string;
  category: string;
  comment: string;
}

export interface SubmitFeedbackResult {
  success: boolean;
  id?: string;
  error?: string;
}

@Injectable({
  providedIn: 'root',
})
export class FeedbackService {
  constructor(
    private readonly appInfoService: AppInfoService = inject(AppInfoService, { optional: true }) as any
  ) {}

  /**
   * Submits user feedback to Cloud Firestore after ensuring anonymous authentication.
   */
  async submitFeedback(payload: SubmitFeedbackPayload): Promise<SubmitFeedbackResult> {
    const trimmedRating = (payload.rating || '').trim();
    const trimmedCategory = (payload.category || '').trim();
    const trimmedComment = (payload.comment || '').trim();

    if (!trimmedRating) {
      return { success: false, error: 'Please select a rating or reaction.' };
    }

    if (!trimmedCategory) {
      return { success: false, error: 'Please select a feedback category.' };
    }

    if (!trimmedComment) {
      return { success: false, error: 'Please enter your comments or thoughts.' };
    }

    if (trimmedComment.length > 5000) {
      return { success: false, error: 'Comments cannot exceed 5000 characters.' };
    }

    // Retrieve real application version
    let appVersion = this.appInfoService?.version ? this.appInfoService.version() : '1.0.0';
    try {
      if (Capacitor.isPluginAvailable('App')) {
        const info = await App.getInfo();
        if (info && info.version) {
          appVersion = info.version;
        }
      }
    } catch {
      // Fallback to configured app version
    }

    if (Capacitor.isNativePlatform()) {
      try {
        const res = await FeedbackPlugin.submitFeedback({
          rating: trimmedRating.slice(0, 30),
          category: trimmedCategory.slice(0, 50),
          comment: trimmedComment.slice(0, 5000),
          appVersion: (appVersion || '1.0.0').slice(0, 30),
        });

        if (res && res.success) {
          return { success: true, id: res.id };
        } else {
          return { success: false, error: 'Submission was not completed. Please try again.' };
        }
      } catch (err: any) {
        const message = err?.message || 'Failed to submit feedback. Please check your internet connection.';
        return { success: false, error: message };
      }
    } else {
      // Non-native (web preview) development fallback
      console.warn('[FeedbackService] Native FeedbackPlugin not available in web mode. Simulating success.');
      return { success: true, id: 'mock-web-' + Date.now() };
    }
  }
}
