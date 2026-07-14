export const ENGINE_RUNNING_VOLTAGE = 13.2;
export const STANDBY_THRESHOLD_MS = 3 * 60 * 1000;

const toFiniteNumber = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

export const getVehicleVoltage = (position) => {
  const power = toFiniteNumber(position?.attributes?.power);
  if (power !== null && power > 0) {
    return power;
  }

  // ST-901 V8 messages expose external power as tenths of a volt in IO field 7.
  if (position?.protocol === 'h02') {
    const rawPower = toFiniteNumber(position?.attributes?.io7);
    const voltage = rawPower !== null ? rawPower / 10 : null;
    if (voltage !== null && voltage >= 5 && voltage <= 36) {
      return voltage;
    }
  }

  return null;
};

export const isVehicleMoving = (position) => {
  const motion = position?.attributes?.motion;
  return typeof motion === 'boolean' ? motion : Number(position?.speed) > 0.01;
};

export const isEngineRunning = (voltage) => voltage >= ENGINE_RUNNING_VOLTAGE;

export const getStationaryState = (position) => {
  const voltage = getVehicleVoltage(position);
  if (voltage !== null) {
    return isEngineRunning(voltage) ? 'standby' : 'parked';
  }

  const ignition = position?.attributes?.ignition;
  return ignition === false ? 'parked' : 'standby';
};

export const formatStandbyDuration = (value, t) => {
  const totalMinutes = Math.max(0, Math.floor(value / 60000));
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  const hourUnit = t?.('sharedHourAbbreviation') || 'h';
  const minuteUnit = t?.('sharedMinuteAbbreviation') || 'm';

  if (days > 0) {
    return `${days}d ${hours}${hourUnit}`;
  }
  if (hours > 0) {
    return `${hours}${hourUnit} ${minutes}${minuteUnit}`;
  }
  return `${minutes}${minuteUnit}`;
};

export const getStationarySegments = (positions, threshold = STANDBY_THRESHOLD_MS) => {
  const segments = [];
  let startIndex = null;

  const addSegment = (endIndex) => {
    if (startIndex === null || endIndex < startIndex) return;

    const startTime = new Date(positions[startIndex].fixTime).getTime();
    const endTime = new Date(positions[endIndex].fixTime).getTime();
    const duration = endTime - startTime;
    if (!Number.isFinite(duration) || duration < threshold) return;

    const stationaryPositions = positions.slice(startIndex, endIndex + 1);
    const latitude =
      stationaryPositions.reduce((total, item) => total + item.latitude, 0) /
      stationaryPositions.length;
    const longitude =
      stationaryPositions.reduce((total, item) => total + item.longitude, 0) /
      stationaryPositions.length;

    segments.push({
      startIndex,
      endIndex,
      startTime: positions[startIndex].fixTime,
      endTime: positions[endIndex].fixTime,
      duration,
      latitude,
      longitude,
      state: getStationaryState(positions[endIndex]),
    });
  };

  positions.forEach((position, index) => {
    if (!isVehicleMoving(position)) {
      if (startIndex === null) startIndex = index;
    } else if (startIndex !== null) {
      addSegment(index - 1);
      startIndex = null;
    }
  });

  if (startIndex !== null) {
    addSegment(positions.length - 1);
  }

  return segments;
};

export const getReplayActivitySegments = (positions) => {
  if (!positions.length) return [];

  const segments = [];
  let startIndex = 0;

  const addSegment = (endIndex) => {
    const startPosition = positions[startIndex];
    const endPosition = positions[endIndex];
    const duration =
      new Date(endPosition.fixTime).getTime() - new Date(startPosition.fixTime).getTime();
    const moving = isVehicleMoving(startPosition);
    segments.push({
      startIndex,
      endIndex,
      startTime: startPosition.fixTime,
      endTime: endPosition.fixTime,
      duration: Number.isFinite(duration) ? Math.max(0, duration) : 0,
      state: moving
        ? 'running'
        : duration >= STANDBY_THRESHOLD_MS
          ? getStationaryState(endPosition)
          : 'stopped',
    });
  };

  for (let index = 1; index < positions.length; index += 1) {
    if (isVehicleMoving(positions[index]) !== isVehicleMoving(positions[startIndex])) {
      addSegment(index - 1);
      startIndex = index;
    }
  }
  addSegment(positions.length - 1);

  return segments;
};
