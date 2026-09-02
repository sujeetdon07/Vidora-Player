import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NativeAdCardComponent } from './native-ad-card.component';
import { AdMobService } from '../../../core/services/admob';

describe('NativeAdCardComponent', () => {
  let component: NativeAdCardComponent;
  let fixture: ComponentFixture<NativeAdCardComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [NativeAdCardComponent],
      providers: [AdMobService],
    }).compileComponents();

    fixture = TestBed.createComponent(NativeAdCardComponent);
    component = fixture.componentInstance;
    component.slotId = 'home_top';
    fixture.detectChanges();
  });

  it('should create native ad card component', () => {
    expect(component).toBeTruthy();
  });

  it('should initialize with default slotId', () => {
    expect(component.slotId).toBe('home_top');
  });
});
