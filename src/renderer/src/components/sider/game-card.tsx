import { Button, Card, CardBody, CardFooter } from '@heroui/react'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import BorderSwitch from '@renderer/components/base/border-switch'
import { toast } from '@renderer/components/base/toast'
import { hasAccelTargets } from '@renderer/components/game-accel/helpers'
import { useAppConfig } from '@renderer/hooks/use-app-config'
import { useControledMihomoConfig } from '@renderer/hooks/use-controled-mihomo-config'
import { gameAccelGetState, gameAccelSetEnable } from '@renderer/utils/game-accel-ipc'
import React, { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { IoGameController } from 'react-icons/io5'
import { useLocation, useNavigate } from 'react-router-dom'
import useSWR from 'swr'
import SiderItem from './sider-item'

interface Props {
  iconOnly?: boolean
  expanded?: boolean
}

const GameCard: React.FC<Props> = (props) => {
  const { t } = useTranslation()
  const { appConfig } = useAppConfig()
  const { iconOnly, expanded } = props
  const { disableAnimations = false } = appConfig || {}
  const location = useLocation()
  const navigate = useNavigate()
  const match = location.pathname.includes('/game-accel')
  const { controledMihomoConfig } = useControledMihomoConfig()
  const { data: state, mutate } = useSWR('gameAccelGetState', gameAccelGetState, {
    revalidateOnFocus: false
  })
  const {
    attributes,
    listeners,
    setNodeRef,
    transform: tf,
    transition,
    isDragging
  } = useSortable({
    id: 'game'
  })
  const transform = tf ? { x: tf.x, y: tf.y, scaleX: 1, scaleY: 1 } : null

  useEffect(() => {
    return window.electron.ipcRenderer.on('gameAccelUpdated', () => {
      void mutate()
    })
  }, [mutate])

  const configured = state ? hasAccelTargets(state.config) : false
  const enabled = state?.enable ?? false
  const tunEnabled = controledMihomoConfig?.tun?.enable === true

  const onChange = async (enable: boolean): Promise<void> => {
    if (enable && !tunEnabled) {
      navigate('/game-accel?setup=1')
      return
    }
    try {
      await gameAccelSetEnable(enable)
    } catch (error) {
      toast.error(String(error))
    } finally {
      void mutate()
    }
  }

  const toggle = configured ? (
    <BorderSwitch
      aria-label={t('gameAccel.enable')}
      isShowBorder={match && enabled}
      isSelected={enabled}
      onValueChange={(enable) => void onChange(enable)}
    />
  ) : null

  if (iconOnly) {
    return (
      <SiderItem
        className="col-span-1"
        title={t('sider.cards.game')}
        route="/game-accel"
        icon={<IoGameController className="text-[20px]" />}
        expanded={expanded}
      >
        {toggle}
      </SiderItem>
    )
  }

  return (
    <div
      data-testid="sider-game"
      style={{
        position: 'relative',
        transform: CSS.Transform.toString(transform),
        transition,
        zIndex: isDragging ? 'calc(infinity)' : undefined
      }}
      className="col-span-1 game-card"
    >
      <Card
        fullWidth
        ref={setNodeRef}
        {...attributes}
        {...listeners}
        className={`${match ? 'bg-primary' : 'hover:bg-primary/30'} ${disableAnimations ? '' : `motion-reduce:transition-transform-background ${isDragging ? 'scale-[0.95] tap-highlight-transparent' : ''}`}`}
      >
        <CardBody className="pb-1 pt-0 px-0">
          <div className="flex justify-between">
            <Button
              isIconOnly
              className="bg-transparent pointer-events-none"
              variant="flat"
              color="default"
            >
              <IoGameController
                className={`${match ? 'text-primary-foreground' : 'text-foreground'} text-[24px] font-bold`}
              />
            </Button>
            <span data-testid="sider-game-switch">{toggle}</span>
          </div>
        </CardBody>
        <CardFooter className="pt-1">
          <h3
            className={`text-md font-bold sider-card-title ${match ? 'text-primary-foreground' : 'text-foreground'}`}
          >
            {t('sider.cards.game')}
          </h3>
        </CardFooter>
      </Card>
    </div>
  )
}

export default GameCard
