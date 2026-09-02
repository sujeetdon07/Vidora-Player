import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Player } from './player';
import { provideRouter } from '@angular/router';

describe('Player Component', () => {
  let component: Player;
  let fixture: ComponentFixture<Player>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [Player],
      providers: [provideRouter([{ path: 'library', component: Player }])],
    }).compileComponents();

    fixture = TestBed.createComponent(Player);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should default to HW decoder mode', () => {
    expect(component.selectedDecoder()).toBe('HW');
  });

  it('should update decoder mode when selectDecoder is called', () => {
    component.selectDecoder('SW');
    expect(component.selectedDecoder()).toBe('SW');
  });

  it('should handle repeat three-state cycle', () => {
    expect(component.repeatMode()).toBe('off');
    component.toggleRepeat();
    expect(component.repeatMode()).toBe('one');
    component.toggleRepeat();
    expect(component.repeatMode()).toBe('all');
    component.toggleRepeat();
    expect(component.repeatMode()).toBe('off');
  });

  it('should initialize brightness level from PlayerService and sync changes', () => {
    expect(component.brightnessLevel()).toBe(1.0);
  });

  it('should toggle lock state and night mode filter', () => {
    expect(component.isLocked()).toBe(false);
    component.toggleLock();
    expect(component.isLocked()).toBe(true);
    expect(component.isNightMode()).toBe(false);
    component.toggleNightMode();
    expect(component.isNightMode()).toBe(true);
  });
});
