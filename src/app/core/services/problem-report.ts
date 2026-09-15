import { Injectable, inject } from '@angular/core';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { App } from '@capacitor/app';
import { AppInfoService } from './app-info';

export interface ProblemReportPluginInterface {
  submitProblemReport(options: {
    problemType: string;
    description: string;
    appVersion?: string;
  }): Promise<{ success: boolean; id: string }>;
}

export const ProblemReportPlugin = registerPlugin<ProblemReportPluginInterface>('ProblemReportPlugin');

export interface SubmitProblemReportPayload {
  problemType: string;
  description: string;
}

export interface SubmitProblemReportResult {
  success: boolean;
  id?: string;
  error?: string;
}

@Injectable({
  providedIn: 'root',
})
export class ProblemReportService {
  constructor(
    private readonly appInfoService: AppInfoService = inject(AppInfoService, { optional: true }) as any
  ) {}

  /**
   * Submits a problem report to Cloud Firestore (collection: problem_reports)
   * after ensuring anonymous Firebase authentication.
   */
  async submitProblemReport(payload: SubmitProblemReportPayload): Promise<SubmitProblemReportResult> {
    const trimmedType = (payload.problemType || '').trim();
    const trimmedDesc = (payload.description || '').trim();

    if (!trimmedType) {
      return { success: false, error: 'Please select a problem type.' };
    }

    if (!trimmedDesc) {
      return { success: false, error: 'Please describe the problem before submitting.' };
    }

    if (trimmedDesc.length > 5000) {
      return { success: false, error: 'Description cannot exceed 5000 characters.' };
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
        const res = await ProblemReportPlugin.submitProblemReport({
          problemType: trimmedType.slice(0, 100),
          description: trimmedDesc.slice(0, 5000),
          appVersion: (appVersion || '1.0.0').slice(0, 30),
        });

        if (res && res.success) {
          return { success: true, id: res.id };
        } else {
          return { success: false, error: 'Submission was not completed. Please try again.' };
        }
      } catch (err: any) {
        const message = err?.message || 'Failed to submit problem report. Please check your internet connection.';
        return { success: false, error: message };
      }
    } else {
      // Non-native (web preview) development fallback
      console.warn('[ProblemReportService] Native ProblemReportPlugin not available in web mode. Simulating success.');
      return { success: true, id: 'mock-report-' + Date.now() };
    }
  }
}
