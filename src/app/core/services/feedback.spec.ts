import { describe, it, expect, beforeEach } from 'vitest';
import { FeedbackService } from './feedback';
import { AppInfoService } from './app-info';

describe('FeedbackService', () => {
  let service: FeedbackService;

  beforeEach(() => {
    // Direct instantiation with mocked AppInfoService
    const mockAppInfo = {
      version: () => '2.4',
    } as unknown as AppInfoService;

    service = new FeedbackService(mockAppInfo);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  it('should reject empty comment', async () => {
    const res = await service.submitFeedback({
      rating: 'love',
      category: '✨ Feature Request',
      comment: '   ',
    });
    expect(res.success).toBe(false);
    expect(res.error).toContain('Please enter your comments or thoughts');
  });

  it('should reject empty rating', async () => {
    const res = await service.submitFeedback({
      rating: '',
      category: '✨ Feature Request',
      comment: 'Awesome app!',
    });
    expect(res.success).toBe(false);
    expect(res.error).toContain('Please select a rating');
  });

  it('should reject empty category', async () => {
    const res = await service.submitFeedback({
      rating: 'love',
      category: '',
      comment: 'Awesome app!',
    });
    expect(res.success).toBe(false);
    expect(res.error).toContain('Please select a feedback category');
  });

  it('should reject comments over 5000 chars', async () => {
    const longComment = 'a'.repeat(5001);
    const res = await service.submitFeedback({
      rating: 'love',
      category: '✨ Feature Request',
      comment: longComment,
    });
    expect(res.success).toBe(false);
    expect(res.error).toContain('Comments cannot exceed 5000 characters');
  });

  it('should succeed in non-native web preview environment', async () => {
    const res = await service.submitFeedback({
      rating: 'love',
      category: '✨ Feature Request',
      comment: 'Great app performance!',
    });
    expect(res.success).toBe(true);
    expect(res.id).toBeDefined();
  });
});
