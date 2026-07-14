import { useEffect, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { useNavigate, Link as RouterLink } from 'react-router-dom';
import { Rnd } from 'react-rnd';
import {
  Card,
  CardContent,
  Typography,
  CardActions,
  IconButton,
  Table,
  TableBody,
  TableRow,
  TableCell,
  Menu,
  MenuItem,
  CardMedia,
  TableFooter,
  Link,
  Tooltip,
  Chip,
} from '@mui/material';
import { makeStyles } from 'tss-react/mui';
import CloseIcon from '@mui/icons-material/Close';
import RouteIcon from '@mui/icons-material/Route';
import SendIcon from '@mui/icons-material/Send';
import EditIcon from '@mui/icons-material/Edit';
import DeleteIcon from '@mui/icons-material/Delete';
import PendingIcon from '@mui/icons-material/Pending';

import { useTranslation } from './LocalizationProvider';
import RemoveDialog from './RemoveDialog';
import PositionValue from './PositionValue';
import { useDeviceReadonly, useRestriction } from '../util/permissions';
import usePositionAttributes from '../attributes/usePositionAttributes';
import { devicesActions } from '../../store';
import { useCatch, useCatchCallback } from '../../reactHelper';
import { useAttributePreference } from '../util/preferences';
import fetchOrThrow from '../util/fetchOrThrow';
import { formatVoltage } from '../util/formatter';
import {
  STANDBY_THRESHOLD_MS,
  formatStandbyDuration,
  getStationaryState,
  getVehicleVoltage,
  isEngineRunning,
  isVehicleMoving,
} from '../util/vehicleState';

const STANDBY_HISTORY_MS = 24 * 60 * 60 * 1000;

const useStyles = makeStyles()((theme, { desktopPadding }) => ({
  card: {
    pointerEvents: 'auto',
    width: theme.dimensions.popupMaxWidth,
  },
  header: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: theme.spacing(1, 1, 0, 2),
    color: theme.palette.text.secondary,
  },
  media: {
    height: theme.dimensions.popupImageHeight,
    '& > div': {
      color: theme.palette.common.white,
      mixBlendMode: 'difference',
    },
  },
  content: {
    paddingTop: theme.spacing(1),
    paddingBottom: theme.spacing(1),
    maxHeight: theme.dimensions.cardContentMaxHeight,
    overflow: 'auto',
  },
  icon: {
    width: '25px',
    height: '25px',
    filter: 'brightness(0) invert(1)',
  },
  table: {
    '& .MuiTableCell-sizeSmall': {
      paddingLeft: 0,
      paddingRight: 0,
    },
    '& .MuiTableCell-sizeSmall:first-of-type': {
      paddingRight: theme.spacing(1),
    },
  },
  cell: {
    borderBottom: 'none',
  },
  actions: {
    justifyContent: 'space-between',
  },
  root: {
    pointerEvents: 'none',
    position: 'fixed',
    zIndex: 5,
    left: '50%',
    [theme.breakpoints.up('md')]: {
      left: `calc(50% + ${desktopPadding} / 2)`,
      bottom: theme.spacing(3),
    },
    [theme.breakpoints.down('md')]: {
      left: '50%',
      bottom: `calc(${theme.spacing(3)} + ${theme.dimensions.bottomBarHeight}px)`,
    },
    transform: 'translateX(-50%)',
  },
}));

const StatusRow = ({ name, content }) => {
  const { classes } = useStyles({ desktopPadding: 0 });

  return (
    <TableRow>
      <TableCell className={classes.cell}>
        <Typography variant="body2">{name}</Typography>
      </TableCell>
      <TableCell className={classes.cell}>
        <Typography variant="body2" color="textSecondary">
          {content}
        </Typography>
      </TableCell>
    </TableRow>
  );
};

const useLiveStandby = (deviceId, position, enabled) => {
  const positionRef = useRef(position);
  positionRef.current = position;

  const moving = isVehicleMoving(position);
  const [history, setHistory] = useState({ startTime: null, truncated: false });

  useEffect(() => {
    const controller = new AbortController();
    const currentPosition = positionRef.current;

    if (!enabled || !currentPosition || moving) {
      setHistory({ startTime: null, truncated: false });
      return () => controller.abort();
    }

    setHistory({ startTime: currentPosition.fixTime, truncated: false });
    const endTime = new Date(currentPosition.fixTime).getTime();
    if (!Number.isFinite(endTime)) {
      return () => controller.abort();
    }

    const fromTime = endTime - STANDBY_HISTORY_MS;
    const query = new URLSearchParams({
      deviceId,
      from: new Date(fromTime).toISOString(),
      to: new Date(endTime + 1000).toISOString(),
    });

    fetchOrThrow(`/api/positions?${query.toString()}`, { signal: controller.signal })
      .then((response) => response.json())
      .then((items) => {
        const positions = [...items, currentPosition]
          .filter((item) => Number.isFinite(new Date(item.fixTime).getTime()))
          .sort((a, b) => new Date(a.fixTime).getTime() - new Date(b.fixTime).getTime());
        let startIndex = positions.length - 1;
        while (startIndex > 0 && !isVehicleMoving(positions[startIndex - 1])) {
          startIndex -= 1;
        }
        setHistory({
          startTime: positions[startIndex]?.fixTime || currentPosition.fixTime,
          truncated: startIndex === 0 && !isVehicleMoving(positions[0]),
        });
      })
      .catch((error) => {
        if (error.name !== 'AbortError') {
          setHistory({ startTime: currentPosition.fixTime, truncated: false });
        }
      });

    return () => controller.abort();
  }, [deviceId, enabled, moving]);

  return history;
};

const StatusCard = ({
  deviceId,
  position,
  onClose,
  disableActions,
  desktopPadding = 0,
  standbyStartTime,
  standbyEndTime,
  standbyTruncated = false,
}) => {
  const { classes } = useStyles({ desktopPadding });
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const t = useTranslation();

  const readonly = useRestriction('readonly');
  const deviceReadonly = useDeviceReadonly();

  const shareDisabled = useSelector((state) => state.session.server.attributes.disableShare);
  const user = useSelector((state) => state.session.user);
  const device = useSelector((state) => state.devices.items[deviceId]);

  const deviceImage = device?.attributes?.deviceImage;

  const positionAttributes = usePositionAttributes(t);
  const positionItems = useAttributePreference(
    'positionItems',
    'fixTime,address,speed,power,totalDistance',
  );

  const voltage = getVehicleVoltage(position);
  const positionItemKeys = positionItems.split(',');
  if (voltage !== null && !positionItemKeys.includes('power')) {
    positionItemKeys.splice(Math.min(3, positionItemKeys.length), 0, 'power');
  }

  const liveStandbyEnabled = !disableActions;
  const liveStandby = useLiveStandby(deviceId, position, liveStandbyEnabled);
  const resolvedStandbyStart = standbyStartTime || liveStandby.startTime;
  const resolvedStandbyTruncated = standbyStartTime ? standbyTruncated : liveStandby.truncated;
  const [clock, setClock] = useState(() => Date.now());

  useEffect(() => {
    if (!liveStandbyEnabled || !resolvedStandbyStart || device?.status !== 'online') {
      return undefined;
    }
    setClock(Date.now());
    const timer = setInterval(() => setClock(Date.now()), 30000);
    return () => clearInterval(timer);
  }, [device?.status, liveStandbyEnabled, resolvedStandbyStart]);

  const standbyStart = new Date(resolvedStandbyStart).getTime();
  const standbyEnd = standbyEndTime
    ? new Date(standbyEndTime).getTime()
    : liveStandbyEnabled && device?.status === 'online'
      ? clock
      : new Date(position?.fixTime).getTime();
  const standbyDuration = standbyEnd - standbyStart;
  const showStandby =
    position &&
    !isVehicleMoving(position) &&
    Number.isFinite(standbyDuration) &&
    standbyDuration >= STANDBY_THRESHOLD_MS;
  const stationaryState = showStandby ? getStationaryState(position) : null;
  const stationaryLabel =
    stationaryState === 'parked'
      ? t('positionParked') || 'Parked'
      : t('positionStandby') || 'Standby';

  const navigationAppLink = useAttributePreference('navigationAppLink');
  const navigationAppTitle = useAttributePreference('navigationAppTitle');

  const [anchorEl, setAnchorEl] = useState(null);

  const [removing, setRemoving] = useState(false);

  const handleRemove = useCatch(async (removed) => {
    if (removed) {
      const response = await fetchOrThrow('/api/devices');
      dispatch(devicesActions.refresh(await response.json()));
    }
    setRemoving(false);
  });

  const handleGeofence = useCatchCallback(async () => {
    const newItem = {
      name: t('sharedGeofence'),
      area: `CIRCLE (${position.latitude} ${position.longitude}, 50)`,
    };
    const response = await fetchOrThrow('/api/geofences', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newItem),
    });
    const item = await response.json();
    await fetchOrThrow('/api/permissions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: position.deviceId, geofenceId: item.id }),
    });
    navigate(`/settings/geofence/${item.id}`);
  }, [navigate, position, t]);

  return (
    <>
      <div className={classes.root}>
        {device && (
          <Rnd
            default={{ x: 0, y: 0, width: 'auto', height: 'auto' }}
            enableResizing={false}
            dragHandleClassName="draggable-header"
            style={{ position: 'relative' }}
          >
            <Card elevation={3} className={classes.card}>
              <CardMedia
                className={`draggable-header ${deviceImage ? classes.media : ''}`}
                image={deviceImage && `/api/media/${device.uniqueId}/${deviceImage}`}
              >
                <div className={classes.header}>
                  <Typography variant="body2" color="inherit">
                    {device.name}
                  </Typography>
                  <IconButton size="small" color="inherit" onClick={onClose} onTouchStart={onClose}>
                    <CloseIcon fontSize="small" />
                  </IconButton>
                </div>
              </CardMedia>
              {position && (
                <CardContent className={classes.content}>
                  <Table size="small" className={classes.table}>
                    <TableBody>
                      {showStandby && (
                        <StatusRow
                          name={t('positionStandbyTime') || 'Standby time'}
                          content={
                            <Chip
                              size="small"
                              label={`${stationaryLabel} · ${resolvedStandbyTruncated ? '≥ ' : ''}${formatStandbyDuration(standbyDuration, t)}`}
                              sx={{
                                height: 24,
                                borderRadius: 1,
                                fontWeight: 700,
                                backgroundColor:
                                  stationaryState === 'parked' ? '#e3f2fd' : '#fff3e0',
                                color: stationaryState === 'parked' ? '#0067ff' : '#e65100',
                              }}
                            />
                          }
                        />
                      )}
                      {positionItemKeys
                        .filter(
                          (key) =>
                            (key === 'power' && voltage !== null) ||
                            position.hasOwnProperty(key) ||
                            position.attributes.hasOwnProperty(key),
                        )
                        .map((key) => (
                          <StatusRow
                            key={key}
                            name={positionAttributes[key]?.name || key}
                            content={
                              key === 'power' && voltage !== null ? (
                                <>
                                  {formatVoltage(voltage, t)} ·{' '}
                                  {t(
                                    isEngineRunning(voltage)
                                      ? 'eventIgnitionOn'
                                      : 'eventIgnitionOff',
                                  )}
                                </>
                              ) : (
                                <PositionValue
                                  position={position}
                                  property={position.hasOwnProperty(key) ? key : null}
                                  attribute={position.hasOwnProperty(key) ? null : key}
                                />
                              )
                            }
                          />
                        ))}
                    </TableBody>
                    <TableFooter>
                      <TableRow>
                        <TableCell colSpan={2} className={classes.cell}>
                          <Typography variant="body2">
                            <Link component={RouterLink} to={`/position/${position.id}`}>
                              {t('sharedShowDetails')}
                            </Link>
                          </Typography>
                        </TableCell>
                      </TableRow>
                    </TableFooter>
                  </Table>
                </CardContent>
              )}
              <CardActions className={classes.actions} disableSpacing>
                <Tooltip title={t('sharedExtra')}>
                  <IconButton
                    color="secondary"
                    onClick={(e) => setAnchorEl(e.currentTarget)}
                    disabled={!position}
                  >
                    <PendingIcon />
                  </IconButton>
                </Tooltip>
                <Tooltip title={t('reportReplay')}>
                  <IconButton
                    onClick={() => navigate(`/replay?deviceId=${deviceId}`)}
                    disabled={disableActions || !position}
                  >
                    <RouteIcon />
                  </IconButton>
                </Tooltip>
                <Tooltip title={t('commandTitle')}>
                  <IconButton
                    onClick={() => navigate(`/settings/device/${deviceId}/command`)}
                    disabled={disableActions}
                  >
                    <SendIcon />
                  </IconButton>
                </Tooltip>
                <Tooltip title={t('sharedEdit')}>
                  <IconButton
                    onClick={() => navigate(`/settings/device/${deviceId}`)}
                    disabled={disableActions || deviceReadonly}
                  >
                    <EditIcon />
                  </IconButton>
                </Tooltip>
                <Tooltip title={t('sharedRemove')}>
                  <IconButton
                    color="error"
                    onClick={() => setRemoving(true)}
                    disabled={disableActions || deviceReadonly}
                  >
                    <DeleteIcon />
                  </IconButton>
                </Tooltip>
              </CardActions>
            </Card>
          </Rnd>
        )}
      </div>
      {position && (
        <Menu anchorEl={anchorEl} open={Boolean(anchorEl)} onClose={() => setAnchorEl(null)}>
          <MenuItem
            onClick={() => navigate(`/stream?deviceId=${deviceId}`)}
            disabled={position.protocol !== 'jt808'}
          >
            {t('linkLiveVideo')}
          </MenuItem>
          {!readonly && <MenuItem onClick={handleGeofence}>{t('sharedCreateGeofence')}</MenuItem>}
          <MenuItem
            component="a"
            target="_blank"
            href={`https://www.google.com/maps/search/?api=1&query=${position.latitude}%2C${position.longitude}`}
          >
            {t('linkGoogleMaps')}
          </MenuItem>
          <MenuItem
            component="a"
            target="_blank"
            href={`http://maps.apple.com/?ll=${position.latitude},${position.longitude}`}
          >
            {t('linkAppleMaps')}
          </MenuItem>
          <MenuItem
            component="a"
            target="_blank"
            href={`https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${position.latitude}%2C${position.longitude}&heading=${position.course}`}
          >
            {t('linkStreetView')}
          </MenuItem>
          {navigationAppTitle && navigationAppLink && (
            <MenuItem
              component="a"
              target="_blank"
              href={navigationAppLink
                .replace('{latitude}', position.latitude)
                .replace('{longitude}', position.longitude)}
            >
              {navigationAppTitle}
            </MenuItem>
          )}
          {!shareDisabled && !user.temporary && (
            <MenuItem onClick={() => navigate(`/settings/device/${deviceId}/share`)}>
              <Typography color="secondary">{t('sharedShare')}</Typography>
            </MenuItem>
          )}
        </Menu>
      )}
      <RemoveDialog
        open={removing}
        endpoint="devices"
        itemId={deviceId}
        onResult={(removed) => handleRemove(removed)}
      />
    </>
  );
};

export default StatusCard;
