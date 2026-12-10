import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Manual } from './manual';
import { provideRouter } from '@angular/router';

describe('Manual Component', () => {
  let component: Manual;
  let fixture: ComponentFixture<Manual>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [Manual],
      providers: [provideRouter([])],
    }).compileComponents();

    fixture = TestBed.createComponent(Manual);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create the user manual component', () => {
    expect(component).toBeTruthy();
  });

  it('should display synced version badge', () => {
    expect(component.appVersion()).toContain('1.2.3');
  });

  it('should support search query updates', () => {
    component.searchQuery.set('gesture');
    expect(component.searchQuery()).toBe('gesture');
  });

  it('should allow text size zoom increase and decrease', () => {
    const initial = component.simZoom();
    component.stepSimZoom(0.25);
    expect(component.simZoom()).toBeGreaterThan(initial);
    component.stepSimZoom(-0.25);
    expect(component.simZoom()).toBe(initial);
  });

  it('should reset document zoom to 100', () => {
    component.stepSimZoom(0.5);
    component.resetSimZoom();
    expect(component.simZoom()).toBe(1.0);
  });

  it('should handle section tab selection', () => {
    component.selectSection('gestures-controls');
    expect(component.activeSectionId()).toBe('gestures-controls');
  });
});
