// Just enough of the zip format for the plugin upload. Writing it here keeps the
// same result on every system (PowerShell's own zipping writes backslashes).
import { crc32, deflateRawSync } from 'node:zlib';

const UTF8_NAMES = 0x0800;
const DEFLATE = 8;
const DATE = (1 << 5) | 1; // 1 January 1980: the dates are not needed

// The fields that the local header and the central record share.
function common(buffer, at, { name, data, packed }) {
  buffer.writeUInt16LE(20, at); // version needed
  buffer.writeUInt16LE(UTF8_NAMES, at + 2);
  buffer.writeUInt16LE(DEFLATE, at + 4);
  buffer.writeUInt16LE(DATE, at + 8);
  buffer.writeUInt32LE(crc32(data), at + 10);
  buffer.writeUInt32LE(packed.length, at + 14);
  buffer.writeUInt32LE(data.length, at + 18);
  buffer.writeUInt16LE(name.length, at + 22);
}

// `files` is a list of { name, data }, with "/" between the parts of a name.
export function zip(files) {
  const parts = [];
  const records = [];
  let offset = 0;
  for (const file of files) {
    const entry = { name: Buffer.from(file.name), data: file.data, packed: deflateRawSync(file.data) };
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    common(local, 4, entry);
    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50, 0);
    record.writeUInt16LE(20, 4); // made by: no permissions to carry over
    common(record, 6, entry);
    record.writeUInt32LE(offset, 42);
    parts.push(local, entry.name, entry.packed);
    records.push(record, entry.name);
    offset += local.length + entry.name.length + entry.packed.length;
  }
  const directory = Buffer.concat(records);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}
