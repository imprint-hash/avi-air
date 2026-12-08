import bpy, math, os
A=os.path.expanduser('~/skyislands/assets_v2'); PH=os.path.expanduser('~/skyislands/dl/polyhaven')
bpy.ops.wm.read_factory_settings(use_empty=True)
sc=bpy.context.scene
def imp(n,loc,rot=(0,0,0),s=1):
    before=set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=f'{A}/{n}.glb')
    new=[o for o in bpy.data.objects if o not in before]; roots=[o for o in new if o.parent is None]
    e=bpy.data.objects.new('g_'+n,None); bpy.context.scene.collection.objects.link(e)
    for r in roots: r.parent=e
    e.location=loc; e.rotation_euler=rot; e.scale=(s,s,s)
imp('island_jungle',(6,40,-14),(0,0,0.6),1.6)
imp('island_blossom',(-38,95,-22),(0,0,2),1.8)
imp('island_snow',(40,140,-30),(0,0,1),2.2)
imp('island_desert',(-10,200,-40),(0,0,1),2.4)
imp('plane',(-1.2,0.5,1.6),(0.06,-0.35,math.pi-0.3),1)
for i,(x,y,z) in enumerate([(3,22,2),(8,48,4),(13,74,5)]):
    imp('ring',(x,y,z),(0,0,0.25),0.8)
w=bpy.data.worlds.new('w'); sc.world=w; w.use_nodes=True
nt=w.node_tree; env=nt.nodes.new('ShaderNodeTexEnvironment'); env.image=bpy.data.images.load(f'{PH}/kloofendal_48d_partly_cloudy_puresky.hdr')
nt.links.new(env.outputs[0], nt.nodes['Background'].inputs[0]); nt.nodes['Background'].inputs[1].default_value=1.0
cam=bpy.data.objects.new('cam',bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera=cam
cam.location=(-4.5,-9,2.6); cam.data.lens=30
d=bpy.data.objects.new('t',None); sc.collection.objects.link(d); d.location=(1.5,12,-0.5)
c=cam.constraints.new('TRACK_TO'); c.target=d; c.track_axis='TRACK_NEGATIVE_Z'; c.up_axis='UP_Y'
sun=bpy.data.objects.new('sun',bpy.data.lights.new('sun','SUN')); sc.collection.objects.link(sun); sun.data.energy=3.5; sun.rotation_euler=(0.8,0.2,2.4)
sc.render.engine='CYCLES'; sc.cycles.device='CPU'; sc.cycles.samples=48; sc.cycles.use_denoising=True
sc.render.resolution_x=1080; sc.render.resolution_y=1080
sc.view_settings.view_transform='AgX'; sc.view_settings.look='AgX - Medium High Contrast'
sc.render.image_settings.file_format='JPEG'; sc.render.image_settings.quality=84
sc.render.filepath=os.path.expanduser('~/skyislands/app/public/hero.jpg')
bpy.ops.render.render(write_still=True)
