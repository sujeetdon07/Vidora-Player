import { ComponentFixture, TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { Library } from './library';
import { provideRouter } from '@angular/router';

describe('Library Component', () => {
  let component: Library;
  let fixture: ComponentFixture<Library>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [Library],
      providers: [provideRouter([])],
    }).compileComponents();

    fixture = TestBed.createComponent(Library);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create component with default non-selected state', () => {
    expect(component).toBeTruthy();
    expect(component.selectionMode()).toBe(false);
  });

  it('should play video on single tap when in normal mode', () => {
    expect(component.selectionMode()).toBe(false);
    const mockVideo = { id: 'v1', title: 'Video 1' } as any;
    component.handleVideoClick(new MouseEvent('click'), mockVideo);
    expect(component.selectionMode()).toBe(false);
  });

  it('should enter selection mode on long press', () => {
    const mockVideo = { id: 'v1', title: 'Video 1' } as any;
    component.handleLongPress(mockVideo);
    expect(component.selectionMode()).toBe(true);
    expect(component.selectedIds().has('v1')).toBe(true);
  });

  it('should toggle selection on tap when in selection mode', () => {
    component.enterSelectionMode('v1');
    component.toggleVideoSelection('v2');
    expect(component.selectedIds().has('v2')).toBe(true);
    component.toggleVideoSelection('v2');
    expect(component.selectedIds().has('v2')).toBe(false);
  });

  it('should toggle search mode', () => {
    expect(component.searchActive()).toBe(false);
    component.toggleSearchMode();
    expect(component.searchActive()).toBe(true);
  });

  it('should exit selection mode', () => {
    component.enterSelectionMode('v1');
    expect(component.selectionMode()).toBe(true);
    component.exitSelectionMode();
    expect(component.selectionMode()).toBe(false);
    expect(component.selectedIds().size).toBe(0);
  });

  it('should format size correctly', () => {
    expect(component.formatSize(1024 * 1024 * 50)).toContain('MB');
  });

  it('should render limited access banner when GRANTED_PARTIAL and delegate manageVideoAccess', async () => {
    (component as any).libraryService.videoPermissionState.set('GRANTED_PARTIAL');
    fixture.detectChanges();
    const banner = fixture.nativeElement.querySelector('.lib-perm-banner');
    expect(banner).toBeTruthy();
    expect(banner.textContent).toContain('Limited Video Access');

    const manageSpy = vi.spyOn((component as any).libraryService, 'manageVideoPermission').mockResolvedValue(true);
    await component.manageVideoAccess(false);
    expect(manageSpy).toHaveBeenCalledWith(false);
  });
});
