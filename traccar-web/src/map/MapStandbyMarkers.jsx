import { useCallback, useEffect, useId } from 'react';
import { map } from './core/MapView';
import { findFonts, toMapCoordinates } from './core/mapUtil';
import { useTranslation } from '../common/components/LocalizationProvider';
import { formatStandbyDuration } from '../common/util/vehicleState';

const MapStandbyMarkers = ({ segments, onClick }) => {
  const id = useId();
  const circleId = `${id}-circle`;
  const labelId = `${id}-label`;
  const t = useTranslation();

  const onMouseEnter = () => (map.getCanvas().style.cursor = 'pointer');
  const onMouseLeave = () => (map.getCanvas().style.cursor = '');

  const onMarkerClick = useCallback(
    (event) => {
      event.preventDefault();
      onClick?.(event.features[0].properties.index);
    },
    [onClick],
  );

  useEffect(() => {
    map.addSource(id, {
      type: 'geojson',
      data: {
        type: 'FeatureCollection',
        features: [],
      },
    });
    map.addLayer({
      id: circleId,
      type: 'circle',
      source: id,
      paint: {
        'circle-radius': 9,
        'circle-color': ['case', ['==', ['get', 'state'], 'parked'], '#0067ff', '#f57c00'],
        'circle-stroke-color': '#ffffff',
        'circle-stroke-width': 3,
      },
    });
    map.addLayer({
      id: labelId,
      type: 'symbol',
      source: id,
      layout: {
        'text-field': ['get', 'title'],
        'text-font': findFonts(map),
        'text-size': 12,
        'text-anchor': 'top',
        'text-offset': [0, 1.25],
        'text-allow-overlap': false,
      },
      paint: {
        'text-color': '#263238',
        'text-halo-color': '#ffffff',
        'text-halo-width': 2,
      },
    });

    [circleId, labelId].forEach((layerId) => {
      map.on('mouseenter', layerId, onMouseEnter);
      map.on('mouseleave', layerId, onMouseLeave);
      map.on('click', layerId, onMarkerClick);
    });

    return () => {
      [circleId, labelId].forEach((layerId) => {
        map.off('mouseenter', layerId, onMouseEnter);
        map.off('mouseleave', layerId, onMouseLeave);
        map.off('click', layerId, onMarkerClick);
      });
      if (map.getLayer(labelId)) map.removeLayer(labelId);
      if (map.getLayer(circleId)) map.removeLayer(circleId);
      if (map.getSource(id)) map.removeSource(id);
    };
  }, [circleId, id, labelId, onMarkerClick]);

  useEffect(() => {
    map.getSource(id)?.setData({
      type: 'FeatureCollection',
      features: segments.map((segment) => {
        const stateLabel =
          segment.state === 'parked'
            ? t('positionParked') || 'Parked'
            : t('positionStandby') || 'Standby';
        return {
          type: 'Feature',
          geometry: {
            type: 'Point',
            coordinates: toMapCoordinates(segment.longitude, segment.latitude),
          },
          properties: {
            index: segment.endIndex,
            state: segment.state,
            title: `${stateLabel} · ${formatStandbyDuration(segment.duration, t)}`,
          },
        };
      }),
    });
  }, [id, segments, t]);

  return null;
};

export default MapStandbyMarkers;
