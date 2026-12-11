import { TestBed } from '@angular/core/testing';
import { AppInfoService } from './app-info';

describe('AppInfoService', () => {
  let service: AppInfoService;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(AppInfoService);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  it('should return synced app version matching v1.2.4 Pro', () => {
    expect(service.version()).toBe('1.2.4');
    expect(service.edition()).toBe('Pro');
    expect(service.fullVersionBadge()).toBe('v1.2.4 Pro');
  });
});
