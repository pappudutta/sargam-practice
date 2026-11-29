/**
 * Sorted note event queue.
 * Holds note events ordered chronologically by start time.
 */

export class NoteQueue {
  /**
   * @param {Array<{time: number, duration: number, pitch: number, instrument: string, velocity: number, label: string}>} events
   */
  constructor(events = []) {
    this.notes = [...events].sort((a, b) => {
      if (a.time !== b.time) return a.time - b.time;
      return a.pitch - b.pitch;
    });
  }

  get length() {
    return this.notes.length;
  }

  getTotalDuration() {
    let maxEnd = 0;
    for (const note of this.notes) {
      const end = note.time + note.duration;
      if (end > maxEnd) maxEnd = end;
    }
    return maxEnd;
  }

  getNotesInWindow(startTime, endTime) {
    const result = [];
    for (const note of this.notes) {
      if (note.time >= endTime) break;
      if (note.time >= startTime) {
        result.push(note);
      }
    }
    return result;
  }

  /**
   * Find the note currently active at a given song time, or null if silent.
   * @param {number} songTime
   */
  getActiveNoteAt(songTime) {
    let active = null;
    for (const note of this.notes) {
      if (note.time > songTime) break;
      if (songTime < note.time + note.duration) {
        active = note;
      }
    }
    return active;
  }
}
