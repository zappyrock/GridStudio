// @ts-ignore – Side-effect import attaches Scaffolding to window
import '@turbowarp/packager/dist/scaffolding/scaffolding-full.js';

export interface ScratchSession {
  greenFlag: () => void;
  stopAll: () => void;
}

export async function mountScratchProject(
  container: HTMLElement,
  projectBuffer: ArrayBuffer
): Promise<ScratchSession> {
  const ScaffoldingLib = (window as unknown as { Scaffolding: any }).Scaffolding;
  const scaffolding = new ScaffoldingLib.Scaffolding();

  scaffolding.width = 480;
  scaffolding.height = 360;
  scaffolding.resizeMode = 'preserve-ratio';
  scaffolding.setup();
  scaffolding.appendTo(container);

  await scaffolding.loadProject(projectBuffer);
  scaffolding.start();
  scaffolding.vm.greenFlag();

  return {
    greenFlag: () => {
      scaffolding.start();
      scaffolding.vm.greenFlag();
    },
    stopAll: () => scaffolding.vm.stopAll(),
  };
}
