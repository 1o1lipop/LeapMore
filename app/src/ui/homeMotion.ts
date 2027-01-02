/**
 * True while the home 3D car is on screen and its drive animation is running.
 * Native snapshot capture stalls the WebGL frames for a moment, which shows up
 * as the wheels freezing twice right after returning to Home, so the capture
 * paths wait until the car is parked.
 */
export function homeModelMoving(): boolean {
  return !!document.querySelector('.vehicle-surfaces[data-view="home"] .home-model[data-motion]');
}
