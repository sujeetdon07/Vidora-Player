import { describe, it, expect, beforeEach } from 'vitest';
import { ProblemReportService } from './problem-report';
import { AppInfoService } from './app-info';

describe('ProblemReportService', () => {
  let service: ProblemReportService;

  beforeEach(() => {
    const mockAppInfo = {
      version: () => '2.4',
    } as unknown as AppInfoService;

    service = new ProblemReportService(mockAppInfo);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  it('should reject empty problemType', async () => {
    const res = await service.submitProblemReport({
      problemType: '',
      description: 'The video hangs on startup.',
    });
    expect(res.success).toBe(false);
    expect(res.error).toContain('Please select a problem type');
  });

  it('should reject empty description', async () => {
    const res = await service.submitProblemReport({
      problemType: 'Video not playing',
      description: '   ',
    });
    expect(res.success).toBe(false);
    expect(res.error).toContain('Please describe the problem');
  });

  it('should reject descriptions over 5000 chars', async () => {
    const longDesc = 'x'.repeat(5001);
    const res = await service.submitProblemReport({
      problemType: 'Video not playing',
      description: longDesc,
    });
    expect(res.success).toBe(false);
    expect(res.error).toContain('Description cannot exceed 5000 characters');
  });

  it('should succeed in non-native web preview environment', async () => {
    const res = await service.submitProblemReport({
      problemType: 'Video not playing',
      description: 'MKV audio track 2 is out of sync.',
    });
    expect(res.success).toBe(true);
    expect(res.id).toBeDefined();
  });
});
