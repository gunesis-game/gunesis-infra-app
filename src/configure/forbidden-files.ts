import type { TextFiles } from './text-files.ts';

/**
 * Keeps out of a repo what must never be public: the repos and packages are, and what was public once cannot be taken
 * back. The apps find the project's code and content in their folders instead.
 */
export class ForbiddenFiles {
  readonly #files: TextFiles;
  readonly #skipped = ['node_modules', '.git'];
  readonly #kinds = new Map<string, RegExp>([
    ['C++ code', /\.(?:c|cc|cpp|cxx|h|hh|hpp|hxx|inl|ipp)$/i],
    ['a Blender file', /\.blend\d*$/i],
    ['a file of a Godot project', /(?:\.(?:gd|gdshader|gdshaderinc|tscn|scn|tres|res|pck|import)|(?:^|\/)project\.godot)$/i],
    ['a texture or picture', /\.(?:png|jpe?g|tga|tiff?|exr|hdr|dds|ktx2?|webp|bmp|psd|kra|xcf)$/i],
    ['a model', /\.(?:glb|gltf|fbx|obj|dae|usd[acz]?)$/i],
    ['a sound', /\.(?:wav|ogg|mp3|flac)$/i],
    ['a program', /\.(?:exe|dll|pyd|lib|a|so)$/i],
    ['a key or certificate', /\.(?:key|pem|pfx|p12|crt|cer)$/i],
  ]);

  constructor(files: TextFiles) {
    this.#files = files;
  }

  check(dir: string): string[] {
    return this.#files.list(dir, this.#skipped).flatMap((path) => {
      const found = [...this.#kinds].find(([, pattern]) => pattern.test(path));
      return found ? [`${path} is ${found[0]}; this repo is public, so it belongs in the folder of the app`] : [];
    });
  }
}
