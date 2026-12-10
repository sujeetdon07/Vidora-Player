import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';
import { StatusSaver } from './status-saver';
import { WhatsAppStatusService } from '../../core/services/whatsapp-status.service';

describe('StatusSaver Component', () => {
  let component: StatusSaver;
  let fixture: ComponentFixture<StatusSaver>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [StatusSaver],
      providers: [provideRouter([])],
    }).compileComponents();

    fixture = TestBed.createComponent(StatusSaver);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create status saver component with videos tab active', () => {
    expect(component).toBeTruthy();
    expect(component.activeTab()).toBe('videos');
    expect(component.activeSource()).toBe('whatsapp');
  });

  it('should format duration and file sizes cleanly', () => {
    expect(component.formatDuration(29)).toBe('0:29');
    expect(component.formatSize(512 * 1024)).toBe('512 KB');
    expect(component.formatSize(3 * 1024 * 1024)).toBe('3.0 MB');
  });

  it('should track horizontal slide direction and prioritize thumbnails when switching tabs', () => {
    const statusSvc = TestBed.inject(WhatsAppStatusService);
    const prioSpy = vi.spyOn(statusSvc, 'prioritizeThumbnails');

    expect(component.slideDirection()).toBe('none');
    component.switchTab('images');
    expect(component.activeTab()).toBe('images');
    expect(component.slideDirection()).toBe('left');
    expect(prioSpy).toHaveBeenCalledWith('images', 'whatsapp');

    component.switchTab('saved');
    expect(component.activeTab()).toBe('saved');
    expect(component.slideDirection()).toBe('left');

    component.switchTab('videos');
    expect(component.activeTab()).toBe('videos');
    expect(component.slideDirection()).toBe('right');
  });

  it('should trigger forced refresh when user taps refresh', async () => {
    const statusSvc = TestBed.inject(WhatsAppStatusService);
    const refreshSpy = vi.spyOn(statusSvc, 'refreshStatuses').mockResolvedValue();

    await component.refresh();
    expect(refreshSpy).toHaveBeenCalledWith('whatsapp', true, 'videos');
  });

  it('should expose folder management button in header even when access is already granted', () => {
    component.statusService.hasAccess.set(true);
    fixture.detectChanges();
    const folderBtn = fixture.nativeElement.querySelector('[aria-label="Manage status folder"]');
    expect(folderBtn).toBeTruthy();
  });
});
