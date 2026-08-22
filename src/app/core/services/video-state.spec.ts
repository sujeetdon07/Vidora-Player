import { TestBed } from '@angular/core/testing';

import { VideoState } from './video-state';

describe('VideoState', () => {
  let service: VideoState;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(VideoState);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });
});
